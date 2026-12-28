//! This device as the BLE central (computer to computer): find
//! Arsu peripherals, connect to one, and move chunks.

use std::{
  pin::Pin,
  time::{Duration, Instant},
};

use bluer::{Adapter, AdapterEvent, Address, Device, ErrorKind, gatt::remote::Characteristic};
use futures_util::{Stream, StreamExt};
use vault_sync::{
  gatt::{RX_UUID, SERVICE_UUID, TX_UUID, advertises_arsu, token_of},
  invitation::TOKEN_LEN,
};

use crate::{BleError, le_link::LeLink};

/// An Arsu peripheral found nearby.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Found {
  pub address: Address,
  /// The invitation token it advertises, in pairing mode.
  pub token: Option<[u8; TOKEN_LEN]>,
}

type AdapterEvents = Pin<Box<dyn Stream<Item = AdapterEvent> + Send>>;

/// A search for Arsu peripherals, which goes on until dropped.
pub struct Scan {
  adapter: Adapter,
  events: AdapterEvents,
  /// What `BlueZ` already knew, not heard since.
  known: Vec<Address>,
  seen: Vec<Address>,
}

impl Scan {
  /// Starts searching.
  ///
  /// # Errors
  ///
  /// [`BleError::Bluetooth`] if there is no adapter or discovery fails.
  pub async fn start() -> Result<Self, BleError> {
    let session = bluer::Session::new().await?;
    let adapter = session.default_adapter().await?;
    adapter.set_powered(true).await?;
    let known = adapter.device_addresses().await?;
    let events = Box::pin(adapter.discover_devices_with_changes().await?);
    Ok(Self {
      adapter,
      events,
      known,
      seen: Vec::new(),
    })
  }

  /// The next Arsu peripheral heard, the same one each time its
  /// advertisement or signal changes; `None` once the search has failed.
  ///
  /// `BlueZ` first lists the devices it knew, some with a signal strength
  /// from before, though they may have left since. Those count once there is
  /// news of them; [`Self::finish`] still tells of one without any.
  ///
  /// # Errors
  ///
  /// [`BleError::Bluetooth`] if `BlueZ` can't tell what a device is.
  pub async fn next(&mut self) -> Result<Option<Found>, BleError> {
    while let Some(event) = self.events.next().await {
      let AdapterEvent::DeviceAdded(address) = event else {
        continue;
      };
      if !self.seen.contains(&address) {
        self.seen.push(address);
      }
      if let Some(index) = self.known.iter().position(|known| *known == address) {
        self.known.swap_remove(index);
        continue;
      }
      if let Some(found) = arsu_at(&self.adapter.device(address)?).await? {
        return Ok(Some(found));
      }
    }
    Ok(None)
  }

  /// Ends the search: every Arsu peripheral heard, as it advertises now.
  /// `BlueZ` reports one it already knew at once, with what it advertised
  /// then (a computer that has since started pairing, say).
  ///
  /// # Errors
  ///
  /// As [`Self::next`].
  pub async fn finish(self) -> Result<Vec<Found>, BleError> {
    let mut found = Vec::new();
    for address in &self.seen {
      found.extend(arsu_at(&self.adapter.device(*address)?).await?);
    }
    Ok(found)
  }
}

/// `device`, if it is an Arsu peripheral heard during this discovery.
async fn arsu_at(device: &Device) -> Result<Option<Found>, BleError> {
  match read(device).await {
    // Any device nearby may go while it is read, and BlueZ then forgets it:
    // it is not here, and the others are.
    Err(error) if error.kind == ErrorKind::NotFound => Ok(None),
    read => Ok(read?),
  }
}

/// What `device` advertises, if it is an Arsu peripheral heard now.
async fn read(device: &Device) -> bluer::Result<Option<Found>> {
  // BlueZ remembers what a paired device advertised, but has a signal
  // strength only for those it hears now.
  if device.rssi().await?.is_none() {
    return Ok(None);
  }
  let uuids = device.uuids().await?.unwrap_or_default();
  let service_data = device.service_data().await?.unwrap_or_default();
  Ok(advertises_arsu(&uuids, &service_data).then(|| Found {
    address: device.address(),
    token: token_of(&service_data),
  }))
}

/// How long a device just connected has to show Arsu's service.
const DISCOVERY_TIME: Duration = Duration::from_secs(10);
const DISCOVERY_POLL: Duration = Duration::from_millis(250);

type Notifications = Pin<Box<dyn Stream<Item = Vec<u8>> + Send>>;

/// A connection to an Arsu peripheral.
pub struct Central {
  link: LeLink,
  rx: Characteristic,
  notifications: Notifications,
  att_mtu: usize,
}

impl Central {
  /// Connects to the peripheral at `address`, subscribes to its
  /// notifications and learns the link's MTU.
  ///
  /// # Errors
  ///
  /// [`BleError::Bluetooth`] if the connection fails;
  /// [`BleError::NotArsu`] if the device does not serve Arsu's service.
  pub async fn connect(address: Address) -> Result<Self, BleError> {
    let session = bluer::Session::new().await?;
    let adapter = session.default_adapter().await?;
    let device = adapter.device(address)?;
    // The scan goes on while connecting. A phone paired with the computer
    // advertises from an address that changes, which Linux recognises while
    // scanning; otherwise it leaves that to the Bluetooth controller, and
    // some (Intel 9560) never do: the connection then times out.
    let scanning = adapter.discover_devices().await?;
    let link = LeLink::connect(device.clone(), adapter.name()).await;
    drop(scanning);
    let link = link?;
    match Self::open(&device).await {
      Ok((rx, notifications, att_mtu)) => Ok(Self {
        link,
        rx,
        notifications,
        att_mtu,
      }),
      Err(error) => {
        // A link this opened, to a device that turned out not to serve
        // Arsu (or failed), is not left behind.
        if link.opened() {
          let _ = link.disconnect().await;
        }
        Err(error)
      }
    }
  }

  /// Finds Arsu's characteristics on the connected `device` and
  /// subscribes.
  async fn open(device: &Device) -> Result<(Characteristic, Notifications, usize), BleError> {
    // BlueZ may still list what it knew of the device before connecting.
    let deadline = Instant::now() + DISCOVERY_TIME;
    let (rx, tx) = loop {
      match arsu_characteristics(device).await {
        Err(BleError::NotArsu) if Instant::now() < deadline => {
          tokio::time::sleep(DISCOVERY_POLL).await;
        }
        outcome => break outcome?,
      }
    };
    // Subscribe before writing anything: the peripheral answers by
    // notification.
    let notifications: Notifications = Box::pin(tx.notify().await?);
    // The characteristic's `MTU` property is the link's ATT MTU. (Its
    // write socket would tell too, but `BlueZ` gives one only for
    // characteristics that take writes without response, which Arsu's do
    // not, on a computer or a phone.)
    let att_mtu = rx.mtu().await?;
    Ok((rx, notifications, att_mtu))
  }

  /// The link's ATT MTU, as far as chunk sizes go.
  #[must_use]
  pub fn att_mtu(&self) -> usize {
    self.att_mtu
  }

  /// The next notified chunk; `None` once the peripheral is gone.
  pub async fn next(&mut self) -> Option<Vec<u8>> {
    self.notifications.next().await
  }

  /// Writes a chunk, with response.
  ///
  /// # Errors
  ///
  /// [`BleError::Bluetooth`] if the write fails.
  pub async fn send(&mut self, chunk: &[u8]) -> Result<(), BleError> {
    Ok(self.rx.write(chunk).await?)
  }

  /// Disconnects.
  ///
  /// # Errors
  ///
  /// [`BleError::Bluetooth`] if `BlueZ` refuses.
  pub async fn disconnect(self) -> Result<(), BleError> {
    self.link.disconnect().await
  }
}

/// The `rx` and `tx` characteristics of Arsu's service on `device`.
async fn arsu_characteristics(
  device: &Device,
) -> Result<(Characteristic, Characteristic), BleError> {
  for service in device.services().await? {
    if service.uuid().await? != SERVICE_UUID {
      continue;
    }
    let (mut rx, mut tx) = (None, None);
    for characteristic in service.characteristics().await? {
      match characteristic.uuid().await? {
        uuid if uuid == RX_UUID => rx = Some(characteristic),
        uuid if uuid == TX_UUID => tx = Some(characteristic),
        _ => {}
      }
    }
    if let (Some(rx), Some(tx)) = (rx, tx) {
      return Ok((rx, tx));
    }
  }
  Err(BleError::NotArsu)
}
