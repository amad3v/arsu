/// Calls `$callback!` with the name of every command the frontend may
/// invoke, all of them in `cmd::commands`.
///
/// This is the one list of app commands: `build.rs` reads it to generate
/// an `allow-<command>` permission for each (which makes Tauri deny any
/// command not granted in a capability), and `lib.rs` reads it to
/// register the handlers, so the two cannot drift apart. A new command
/// also has to be granted in `permissions/app-commands.toml`, which a
/// test in `lib.rs` checks.
macro_rules! with_app_commands {
  ($callback:ident) => {
    $callback! {
      vault_exists,
      create_vault,
      unlock_vault,
      lock_vault,
      is_unlocked,
      record_activity,
      device_check,
      answer_root_warning,
      biometric_status,
      enable_biometric_unlock,
      disable_biometric_unlock,
      unlock_with_biometric,
      password_wait,
      change_master_password,
      list_entries,
      get_current_code,
      copy_code,
      copy_invitation_code,
      add_entry_from_uri,
      add_entry_manual,
      delete_entry,
      export_entry_qr,
      export_entry_qr_with_biometric,
      find_duplicates,
      remove_duplicates,
      list_groups,
      fold_groups,
      create_group,
      rename_group,
      delete_group,
      delete_group_and_entries,
      delete_group_and_entries_with_biometric,
      move_entries,
      pick_import_file,
      import_file,
      export_to_aegis_file,
      pick_qr_image,
      get_sync_overview,
      remove_sync_device,
      export_sync_file,
      export_join_file,
      import_sync_file,
      start_bluetooth_sync,
      start_bluetooth_pairing,
      find_bluetooth_devices,
      sync_over_bluetooth,
      join_over_bluetooth,
      stop_bluetooth,
      get_settings,
      update_settings,
      get_about_info,
      copy_about_details,
      prepare_diagnostic_report,
      save_diagnostic_report,
      report_ui_error,
      open_link,
      show_window,
    }
  };
}
