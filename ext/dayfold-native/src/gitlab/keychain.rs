//! Secure device-local storage for GitLab Personal Access Tokens.
//!
//! - On macOS & iOS: uses Apple Security.framework Keychain (`kSecClassGenericPassword`,
//!   `kSecAttrSynchronizable = false`, `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`)
//!   scoped by app service, normalized instance base URL, and account key.
//! - Under automated tests (`cfg(test)` or `DAYFOLD_EPHEMERAL_TEST` set): uses an isolated
//!   in-memory store so tests never write to the developer's real Keychain.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use sha2::{Digest, Sha256};

const KEYCHAIN_SERVICE: &str = "com.liuyue.Dayfold.gitlab";

fn ephemeral_store() -> &'static Mutex<HashMap<String, String>> {
    static STORE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn use_ephemeral_keychain() -> bool {
    cfg!(test) || std::env::var_os("DAYFOLD_EPHEMERAL_TEST").is_some()
}

/// Derives a deterministic, isolated Keychain account identifier scoped by instance and account.
pub fn account_key(instance_base_url: &str, account_label: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(instance_base_url.trim().as_bytes());
    hasher.update(b"\0");
    hasher.update(account_label.trim().to_ascii_lowercase().as_bytes());
    let digest = hasher.finalize();
    let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
    format!("gitlab:{hex}")
}

/// Stores a GitLab token in the local Keychain (never synced via iCloud Keychain).
pub fn store_token(instance_base_url: &str, account_label: &str, token: &str) -> Result<(), String> {
    let trimmed = token.trim();
    if trimmed.is_empty() {
        return Err("Access Token 不能为空。".to_string());
    }
    let acct = account_key(instance_base_url, account_label);
    if use_ephemeral_keychain() {
        let mut guard = ephemeral_store()
            .lock()
            .map_err(|_| "无法访问测试凭证存储。".to_string())?;
        guard.insert(acct, trimmed.to_string());
        return Ok(());
    }
    platform_store_token(&acct, trimmed)
}

/// Reads a stored GitLab token from the local Keychain (used internally by the native Rust client only).
pub fn load_token(instance_base_url: &str, account_label: &str) -> Result<Option<String>, String> {
    let acct = account_key(instance_base_url, account_label);
    if use_ephemeral_keychain() {
        let guard = ephemeral_store()
            .lock()
            .map_err(|_| "无法访问测试凭证存储。".to_string())?;
        return Ok(guard.get(&acct).cloned());
    }
    platform_load_token(&acct)
}

/// Removes a stored GitLab token from the local Keychain.
pub fn delete_token(instance_base_url: &str, account_label: &str) -> Result<(), String> {
    let acct = account_key(instance_base_url, account_label);
    if use_ephemeral_keychain() {
        let mut guard = ephemeral_store()
            .lock()
            .map_err(|_| "无法访问测试凭证存储。".to_string())?;
        guard.remove(&acct);
        return Ok(());
    }
    platform_delete_token(&acct)
}

/// Checks whether a token exists in the local Keychain without returning the secret.
pub fn has_token(instance_base_url: &str, account_label: &str) -> bool {
    load_token(instance_base_url, account_label)
        .ok()
        .flatten()
        .map(|t| !t.trim().is_empty())
        .unwrap_or(false)
}

/// Clears all entries in the ephemeral test Keychain (no-op in production).
#[cfg(test)]
pub fn clear_ephemeral_for_test() {
    if let Ok(mut guard) = ephemeral_store().lock() {
        guard.clear();
    }
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
mod apple {
    use std::ffi::c_void;
    use std::ptr;

    use super::KEYCHAIN_SERVICE;

    type OSStatus = i32;
    type CFTypeRef = *const c_void;
    type CFStringRef = *const c_void;
    type CFDataRef = *const c_void;
    type CFDictionaryRef = *const c_void;
    type CFAllocatorRef = *const c_void;
    type CFIndex = isize;
    type CFStringEncoding = u32;

    const K_CF_STRING_ENCODING_UTF8: CFStringEncoding = 0x0800_0100;
    const ERR_SEC_SUCCESS: OSStatus = 0;
    const ERR_SEC_ITEM_NOT_FOUND: OSStatus = -25300;
    const ERR_SEC_DUPLICATE_ITEM: OSStatus = -25299;

    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        static kCFAllocatorDefault: CFAllocatorRef;
        static kCFBooleanTrue: CFTypeRef;
        static kCFBooleanFalse: CFTypeRef;
        static kCFTypeDictionaryKeyCallBacks: c_void;
        static kCFTypeDictionaryValueCallBacks: c_void;

        fn CFStringCreateWithBytes(
            alloc: CFAllocatorRef,
            bytes: *const u8,
            num_bytes: CFIndex,
            encoding: CFStringEncoding,
            is_external_representation: u8,
        ) -> CFStringRef;

        fn CFDataCreate(alloc: CFAllocatorRef, bytes: *const u8, length: CFIndex) -> CFDataRef;
        fn CFDataGetLength(the_data: CFDataRef) -> CFIndex;
        fn CFDataGetBytePtr(the_data: CFDataRef) -> *const u8;

        fn CFDictionaryCreate(
            allocator: CFAllocatorRef,
            keys: *const CFTypeRef,
            values: *const CFTypeRef,
            num_values: CFIndex,
            key_callbacks: *const c_void,
            value_callbacks: *const c_void,
        ) -> CFDictionaryRef;

        fn CFRelease(cf: CFTypeRef);
    }

    #[link(name = "Security", kind = "framework")]
    unsafe extern "C" {
        static kSecClass: CFStringRef;
        static kSecClassGenericPassword: CFStringRef;
        static kSecAttrService: CFStringRef;
        static kSecAttrAccount: CFStringRef;
        static kSecAttrSynchronizable: CFStringRef;
        static kSecAttrAccessible: CFStringRef;
        static kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly: CFStringRef;
        static kSecValueData: CFStringRef;
        static kSecReturnData: CFStringRef;
        static kSecMatchLimit: CFStringRef;
        static kSecMatchLimitOne: CFStringRef;

        fn SecItemAdd(attributes: CFDictionaryRef, result: *mut CFTypeRef) -> OSStatus;
        fn SecItemCopyMatching(query: CFDictionaryRef, result: *mut CFTypeRef) -> OSStatus;
        fn SecItemUpdate(query: CFDictionaryRef, attributes_to_update: CFDictionaryRef) -> OSStatus;
        fn SecItemDelete(query: CFDictionaryRef) -> OSStatus;
    }

    struct CfOwned(CFTypeRef);

    impl Drop for CfOwned {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { CFRelease(self.0) };
            }
        }
    }

    fn make_cf_string(s: &str) -> Result<CfOwned, String> {
        let ptr = unsafe {
            CFStringCreateWithBytes(
                kCFAllocatorDefault,
                s.as_ptr(),
                s.len() as CFIndex,
                K_CF_STRING_ENCODING_UTF8,
                0,
            )
        };
        if ptr.is_null() {
            return Err("创建 Keychain 字符串失败。".to_string());
        }
        Ok(CfOwned(ptr))
    }

    fn make_cf_data(bytes: &[u8]) -> Result<CfOwned, String> {
        let ptr = unsafe { CFDataCreate(kCFAllocatorDefault, bytes.as_ptr(), bytes.len() as CFIndex) };
        if ptr.is_null() {
            return Err("创建 Keychain 数据失败。".to_string());
        }
        Ok(CfOwned(ptr))
    }

    fn make_cf_dict(pairs: &[(CFTypeRef, CFTypeRef)]) -> Result<CfOwned, String> {
        let keys: Vec<CFTypeRef> = pairs.iter().map(|(k, _)| *k).collect();
        let vals: Vec<CFTypeRef> = pairs.iter().map(|(_, v)| *v).collect();
        let ptr = unsafe {
            CFDictionaryCreate(
                kCFAllocatorDefault,
                keys.as_ptr(),
                vals.as_ptr(),
                pairs.len() as CFIndex,
                &kCFTypeDictionaryKeyCallBacks as *const c_void,
                &kCFTypeDictionaryValueCallBacks as *const c_void,
            )
        };
        if ptr.is_null() {
            return Err("创建 Keychain 字典失败。".to_string());
        }
        Ok(CfOwned(ptr))
    }

    pub fn store_token(account: &str, token: &str) -> Result<(), String> {
        let service_cf = make_cf_string(KEYCHAIN_SERVICE)?;
        let account_cf = make_cf_string(account)?;
        let data_cf = make_cf_data(token.as_bytes())?;

        let add_dict = unsafe {
            make_cf_dict(&[
                (kSecClass, kSecClassGenericPassword),
                (kSecAttrService, service_cf.0),
                (kSecAttrAccount, account_cf.0),
                (kSecAttrSynchronizable, kCFBooleanFalse),
                (kSecAttrAccessible, kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly),
                (kSecValueData, data_cf.0),
            ])?
        };

        let status = unsafe { SecItemAdd(add_dict.0, ptr::null_mut()) };
        if status == ERR_SEC_SUCCESS {
            return Ok(());
        }
        if status == ERR_SEC_DUPLICATE_ITEM {
            let query = unsafe {
                make_cf_dict(&[
                    (kSecClass, kSecClassGenericPassword),
                    (kSecAttrService, service_cf.0),
                    (kSecAttrAccount, account_cf.0),
                    (kSecAttrSynchronizable, kCFBooleanFalse),
                ])?
            };
            let update = unsafe {
                make_cf_dict(&[
                    (kSecAttrAccessible, kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly),
                    (kSecValueData, data_cf.0),
                ])?
            };
            let upd_status = unsafe { SecItemUpdate(query.0, update.0) };
            if upd_status == ERR_SEC_SUCCESS {
                return Ok(());
            }
            return Err(format!("更新本机钥匙串凭证失败（OSStatus {upd_status}）。"));
        }
        Err(format!("写入本机钥匙串凭证失败（OSStatus {status}）。"))
    }

    pub fn load_token(account: &str) -> Result<Option<String>, String> {
        let service_cf = make_cf_string(KEYCHAIN_SERVICE)?;
        let account_cf = make_cf_string(account)?;

        let query = unsafe {
            make_cf_dict(&[
                (kSecClass, kSecClassGenericPassword),
                (kSecAttrService, service_cf.0),
                (kSecAttrAccount, account_cf.0),
                (kSecAttrSynchronizable, kCFBooleanFalse),
                (kSecReturnData, kCFBooleanTrue),
                (kSecMatchLimit, kSecMatchLimitOne),
            ])?
        };

        let mut result: CFTypeRef = ptr::null();
        let status = unsafe { SecItemCopyMatching(query.0, &mut result) };
        if status == ERR_SEC_ITEM_NOT_FOUND {
            return Ok(None);
        }
        if status != ERR_SEC_SUCCESS {
            return Err(format!("读取本机钥匙串凭证失败（OSStatus {status}）。"));
        }
        if result.is_null() {
            return Ok(None);
        }
        let owned = CfOwned(result);
        let len = unsafe { CFDataGetLength(owned.0) };
        if len <= 0 {
            return Ok(None);
        }
        let ptr = unsafe { CFDataGetBytePtr(owned.0) };
        if ptr.is_null() {
            return Ok(None);
        }
        let slice = unsafe { std::slice::from_raw_parts(ptr, len as usize) };
        let token = std::str::from_utf8(slice)
            .map_err(|_| "钥匙串中的凭证编码损坏。".to_string())?
            .to_string();
        Ok(Some(token))
    }

    pub fn delete_token(account: &str) -> Result<(), String> {
        let service_cf = make_cf_string(KEYCHAIN_SERVICE)?;
        let account_cf = make_cf_string(account)?;

        let query = unsafe {
            make_cf_dict(&[
                (kSecClass, kSecClassGenericPassword),
                (kSecAttrService, service_cf.0),
                (kSecAttrAccount, account_cf.0),
                (kSecAttrSynchronizable, kCFBooleanFalse),
            ])?
        };

        let status = unsafe { SecItemDelete(query.0) };
        if status == ERR_SEC_SUCCESS || status == ERR_SEC_ITEM_NOT_FOUND {
            return Ok(());
        }
        Err(format!("清除本机钥匙串凭证失败（OSStatus {status}）。"))
    }
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
fn platform_store_token(account: &str, token: &str) -> Result<(), String> {
    apple::store_token(account, token)
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
fn platform_load_token(account: &str) -> Result<Option<String>, String> {
    apple::load_token(account)
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
fn platform_delete_token(account: &str) -> Result<(), String> {
    apple::delete_token(account)
}

#[cfg(not(any(target_os = "macos", target_os = "ios")))]
fn platform_store_token(account: &str, token: &str) -> Result<(), String> {
    let mut guard = ephemeral_store()
        .lock()
        .map_err(|_| "无法访问凭证存储。".to_string())?;
    guard.insert(account.to_string(), token.to_string());
    Ok(())
}

#[cfg(not(any(target_os = "macos", target_os = "ios")))]
fn platform_load_token(account: &str) -> Result<Option<String>, String> {
    let guard = ephemeral_store()
        .lock()
        .map_err(|_| "无法访问凭证存储。".to_string())?;
    Ok(guard.get(account).cloned())
}

#[cfg(not(any(target_os = "macos", target_os = "ios")))]
fn platform_delete_token(account: &str) -> Result<(), String> {
    let mut guard = ephemeral_store()
        .lock()
        .map_err(|_| "无法访问凭证存储。".to_string())?;
    guard.remove(account);
    Ok(())
}
