# The plugin class is found by name at run time.
-keep class io.github.amad3v.arsu.biometric.BiometricPlugin { *; }

# Android 8, and Samsung's Android 9, answer a fingerprint through
# FingerprintManager, which SDK 37 no longer has: R8 sees nothing call these
# methods and removes them, so the answer is never heard. (androidx.biometric
# has this rule itself from 1.4.0 on.)
-keepclassmembers class androidx.core.hardware.fingerprint.FingerprintManagerCompat$* {
  public void onAuthentication*(...);
}
