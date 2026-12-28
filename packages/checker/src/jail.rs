//! `openmente-checker jail <folder> <program> [args...]`: starts a plugin's worker held to its own folder.
//!
//! On Linux, Landlock allows reading the plugin's folder, its runtime and the system's files, executing the runtime and
//! programs in the folder, and nothing else; a seccomp filter refuses connections, other processes' memory and mounting.
//! On Windows, an AppContainer with no capabilities reads the runtime and the plugin's folder (granted to it), writes no
//! file there and has no network. On a Mac `confine.ts` uses `sandbox-exec` instead and never starts this program.

use std::path::Path;

use wasmtime::Result;

#[cfg(target_os = "linux")]
mod linux {
    use super::*;
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;

    const SYS_LANDLOCK_CREATE_RULESET: libc::c_long = libc::SYS_landlock_create_ruleset;
    const SYS_LANDLOCK_ADD_RULE: libc::c_long = libc::SYS_landlock_add_rule;
    const SYS_LANDLOCK_RESTRICT_SELF: libc::c_long = libc::SYS_landlock_restrict_self;
    const LANDLOCK_CREATE_RULESET_VERSION: u32 = 1;
    const LANDLOCK_RULE_PATH_BENEATH: u32 = 1;

    const EXECUTE: u64 = 1 << 0;
    const WRITE_FILE: u64 = 1 << 1;
    const READ_FILE: u64 = 1 << 2;
    const READ_DIR: u64 = 1 << 3;
    const REFER: u64 = 1 << 13;
    const TRUNCATE: u64 = 1 << 14;
    const IOCTL_DEV: u64 = 1 << 15;
    const BIND_TCP: u64 = 1 << 0;
    const CONNECT_TCP: u64 = 1 << 1;

    #[repr(C)]
    struct RulesetAttr {
        handled_access_fs: u64,
        handled_access_net: u64,
    }

    #[repr(C, packed)]
    struct PathBeneath {
        allowed_access: u64,
        parent_fd: i32,
    }

    fn syscall(number: libc::c_long, a: libc::c_long, b: libc::c_long, c: libc::c_long) -> libc::c_long {
        unsafe { libc::syscall(number, a, b, c) }
    }

    fn abi() -> Result<u64> {
        let version = syscall(SYS_LANDLOCK_CREATE_RULESET, 0, 0, LANDLOCK_CREATE_RULESET_VERSION as libc::c_long);
        if version < 1 {
            return Err(wasmtime::format_err!(
                "Plugin confinement needs Landlock (Linux 5.13 or later): {}",
                std::io::Error::last_os_error()
            ));
        }
        Ok(version as u64)
    }

    fn all_fs(abi: u64) -> u64 {
        let mut mask = (1u64 << 13) - 1; // ABI 1
        if abi >= 2 {
            mask |= REFER;
        }
        if abi >= 3 {
            mask |= TRUNCATE;
        }
        if abi >= 5 {
            mask |= IOCTL_DEV;
        }
        mask
    }

    fn open_path(path: &Path) -> Option<i32> {
        let text = CString::new(path.as_os_str().as_bytes()).ok()?;
        let fd = unsafe { libc::open(text.as_ptr(), libc::O_PATH | libc::O_CLOEXEC) };
        (fd >= 0).then_some(fd)
    }

    fn add_path(ruleset: i32, path: &Path, allow: u64, handled: u64, required: bool) -> Result<()> {
        let Some(fd) = open_path(path) else {
            if required {
                return Err(wasmtime::format_err!("Plugin confinement can't open {}: {}", path.display(), std::io::Error::last_os_error()));
            }
            return Ok(());
        };
        let meta = std::fs::metadata(path);
        let is_dir = meta.as_ref().map(|m| m.is_dir()).unwrap_or(false);
        let mut allowed = allow & handled;
        if !is_dir {
            allowed &= !READ_DIR;
        }
        if allowed == 0 {
            unsafe { libc::close(fd) };
            return Ok(());
        }
        let rule = PathBeneath { allowed_access: allowed, parent_fd: fd };
        let result = syscall(
            SYS_LANDLOCK_ADD_RULE,
            ruleset as libc::c_long,
            LANDLOCK_RULE_PATH_BENEATH as libc::c_long,
            &rule as *const PathBeneath as libc::c_long,
        );
        unsafe { libc::close(fd) };
        if result < 0 {
            return Err(wasmtime::format_err!("Plugin confinement can't allow {}: {}", path.display(), std::io::Error::last_os_error()));
        }
        Ok(())
    }

    #[repr(C)]
    struct SockFilter {
        code: u16,
        jt: u8,
        jf: u8,
        k: u32,
    }
    #[repr(C)]
    struct SockFprog {
        len: u16,
        filter: *const SockFilter,
    }

    fn seccomp() -> Result<()> {
        const LD_W_ABS: u16 = 0x20;
        const JEQ_K: u16 = 0x15;
        const RET_K: u16 = 0x06;
        const ALLOW: u32 = 0x7fff_0000;
        let deny: u32 = 0x0005_0000 | (libc::EPERM as u32);
        let blocked = [
            libc::SYS_connect,
            libc::SYS_bind,
            libc::SYS_listen,
            libc::SYS_accept,
            libc::SYS_accept4,
            libc::SYS_sendto,
            libc::SYS_sendmsg,
            libc::SYS_sendmmsg,
            libc::SYS_recvfrom,
            libc::SYS_recvmsg,
            libc::SYS_recvmmsg,
            libc::SYS_io_uring_setup,
            libc::SYS_io_uring_enter,
            libc::SYS_io_uring_register,
            libc::SYS_ptrace,
            libc::SYS_process_vm_readv,
            libc::SYS_process_vm_writev,
            libc::SYS_setns,
            libc::SYS_unshare,
            libc::SYS_mount,
            libc::SYS_umount2,
            libc::SYS_pivot_root,
            libc::SYS_chroot,
        ];
        // Only the native ABI: x32 or 32-bit compatibility calls mustn't slip round the list by another number.
        const AUDIT_ARCH: u32 = if cfg!(target_arch = "x86_64") {
            0xc000_003e
        } else if cfg!(target_arch = "aarch64") {
            0xc000_00b7
        } else {
            0
        };
        let mut filter = vec![
            SockFilter { code: LD_W_ABS, jt: 0, jf: 0, k: 4 }, // offsetof(seccomp_data, arch)
            SockFilter { code: JEQ_K, jt: 1, jf: 0, k: AUDIT_ARCH },
            SockFilter { code: RET_K, jt: 0, jf: 0, k: deny },
            SockFilter { code: LD_W_ABS, jt: 0, jf: 0, k: 0 }, // offsetof(seccomp_data, nr)
        ];
        for nr in blocked {
            filter.push(SockFilter { code: JEQ_K, jt: 0, jf: 1, k: nr as u32 });
            filter.push(SockFilter { code: RET_K, jt: 0, jf: 0, k: deny });
        }
        filter.push(SockFilter { code: RET_K, jt: 0, jf: 0, k: ALLOW });
        let prog = SockFprog { len: filter.len() as u16, filter: filter.as_ptr() };
        let result = unsafe {
            libc::prctl(
                libc::PR_SET_SECCOMP,
                libc::SECCOMP_MODE_FILTER as libc::c_ulong,
                &prog as *const SockFprog,
                0,
                0,
            )
        };
        if result != 0 {
            return Err(wasmtime::format_err!("Plugin confinement can't add the network filter: {}", std::io::Error::last_os_error()));
        }
        Ok(())
    }

    pub fn run(folder: &Path, program: &Path, args: &[&str]) -> Result<()> {
        let abi = abi()?;
        let handled = all_fs(abi);
        let mut attr = RulesetAttr { handled_access_fs: handled, handled_access_net: 0 };
        let attr_size = if abi >= 4 {
            attr.handled_access_net = BIND_TCP | CONNECT_TCP;
            std::mem::size_of::<RulesetAttr>()
        } else {
            std::mem::size_of::<u64>()
        };
        let ruleset = syscall(SYS_LANDLOCK_CREATE_RULESET, &attr as *const RulesetAttr as libc::c_long, attr_size as libc::c_long, 0);
        if ruleset < 0 {
            return Err(wasmtime::format_err!("Plugin confinement can't start Landlock: {}", std::io::Error::last_os_error()));
        }
        let ruleset = ruleset as i32;
        let read = READ_FILE | READ_DIR;
        let full = read | EXECUTE;
        let mut added = Ok(());
        // Its own folder and engine; the runtime itself; shared libraries may run, other system files are read only.
        added = added.and_then(|_| add_path(ruleset, folder, full, handled, true));
        added = added.and_then(|_| add_path(ruleset, program, READ_FILE | EXECUTE, handled, true));
        for path in ["/usr", "/etc", "/bin", "/sbin", "/proc/self"] {
            added = added.and_then(|_| add_path(ruleset, Path::new(path), read, handled, false));
        }
        // Shared libraries are only read; the runtime's dynamic loader is the one program outside the folder that may run.
        for path in ["/lib", "/lib64", "/usr/lib", "/usr/lib64", "/usr/local/lib", "/usr/local/lib64"] {
            added = added.and_then(|_| add_path(ruleset, Path::new(path), read, handled, false));
        }
        for path in [
            "/lib64/ld-linux-x86-64.so.2",
            "/lib64/ld-linux-aarch64.so.1",
            "/lib/x86_64-linux-gnu/ld-linux-x86-64.so.2",
            "/lib/aarch64-linux-gnu/ld-linux-aarch64.so.1",
            "/usr/lib64/ld-linux-x86-64.so.2",
            "/usr/lib/ld-linux-aarch64.so.1",
            "/usr/lib/x86_64-linux-gnu/ld-linux-x86-64.so.2",
            "/usr/lib/aarch64-linux-gnu/ld-linux-aarch64.so.1",
        ] {
            added = added.and_then(|_| add_path(ruleset, Path::new(path), READ_FILE | EXECUTE, handled, false));
        }
        for path in ["/proc/cpuinfo", "/proc/stat", "/proc/meminfo", "/dev/null", "/dev/zero", "/dev/urandom", "/dev/random"] {
            added = added.and_then(|_| add_path(ruleset, Path::new(path), READ_FILE, handled, false));
        }
        for path in ["/dev/null", "/dev/zero", "/dev/urandom", "/dev/random"] {
            added = added.and_then(|_| add_path(ruleset, Path::new(path), READ_FILE | WRITE_FILE, handled, false));
        }
        if let Err(err) = added {
            unsafe { libc::close(ruleset) };
            return Err(err);
        }
        let no_new_privs = unsafe { libc::prctl(libc::PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) };
        if no_new_privs != 0 {
            unsafe { libc::close(ruleset) };
            return Err(wasmtime::format_err!("Plugin confinement can't refuse new privileges: {}", std::io::Error::last_os_error()));
        }
        let restricted = syscall(SYS_LANDLOCK_RESTRICT_SELF, ruleset as libc::c_long, 0, 0);
        unsafe { libc::close(ruleset) };
        if restricted != 0 {
            return Err(wasmtime::format_err!("Plugin confinement can't apply Landlock: {}", std::io::Error::last_os_error()));
        }
        seccomp()?;

        let program_c = CString::new(program.as_os_str().as_bytes())
            .map_err(|_| wasmtime::format_err!("Plugin confinement: the program's path has a NUL"))?;
        let mut text: Vec<CString> = Vec::with_capacity(args.len() + 1);
        text.push(program_c.clone());
        for arg in args {
            text.push(
                CString::new(arg.as_bytes()).map_err(|_| wasmtime::format_err!("Plugin confinement: an argument has a NUL"))?,
            );
        }
        let mut pointers: Vec<*const libc::c_char> = text.iter().map(|s| s.as_ptr()).collect();
        pointers.push(std::ptr::null());
        unsafe { libc::execv(program_c.as_ptr(), pointers.as_ptr()) };
        let message = format!("Plugin confinement could not start {}: {}\n", program.display(), std::io::Error::last_os_error());
        let _ = std::io::Write::write_all(&mut std::io::stderr(), message.as_bytes());
        std::process::exit(126);
    }

}

#[cfg(windows)]
mod windows {
    use super::*;
    use std::ffi::c_void;
    use std::iter;
    use std::mem::{size_of, zeroed};
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, LocalFree, HLOCAL};
    use windows_sys::Win32::Security::Authorization::{
        GetNamedSecurityInfoW, SetEntriesInAclW, SetNamedSecurityInfoW, EXPLICIT_ACCESS_W, GRANT_ACCESS, SE_FILE_OBJECT,
        TRUSTEE_IS_SID, TRUSTEE_IS_UNKNOWN, TRUSTEE_W,
    };
    use windows_sys::Win32::Security::Isolation::{
        CreateAppContainerProfile, DeleteAppContainerProfile, DeriveAppContainerSidFromAppContainerName,
    };
    use windows_sys::Win32::Security::{
        ACL, DACL_SECURITY_INFORMATION, FreeSid, PSECURITY_DESCRIPTOR, PSID, SECURITY_CAPABILITIES, SID_AND_ATTRIBUTES,
        SUB_CONTAINERS_AND_OBJECTS_INHERIT,
    };
    use windows_sys::Win32::System::Console::{GetStdHandle, STD_ERROR_HANDLE, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE};
    use windows_sys::Win32::System::Threading::{
        CreateProcessW, DeleteProcThreadAttributeList, GetExitCodeProcess, InitializeProcThreadAttributeList,
        ResumeThread, UpdateProcThreadAttribute, WaitForSingleObject, CREATE_SUSPENDED, EXTENDED_STARTUPINFO_PRESENT,
        INFINITE, LPPROC_THREAD_ATTRIBUTE_LIST, PROCESS_INFORMATION, PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,
        STARTF_USESTDHANDLES, STARTUPINFOEXW,
    };
    use windows_sys::Win32::Foundation::{SetHandleInformation, ERROR_SUCCESS, HANDLE_FLAG_INHERIT};

    const ACCESS: u32 = 0x0012_00A9; // FILE_GENERIC_READ | FILE_GENERIC_EXECUTE

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain(iter::once(0)).collect()
    }

    fn quote(arg: &str) -> String {
        if !arg.is_empty() && !arg.chars().any(|c| matches!(c, ' ' | '\t' | '"')) {
            return arg.to_string();
        }
        let mut out = String::from("\"");
        let mut slashes = 0usize;
        for ch in arg.chars() {
            match ch {
                '\\' => slashes += 1,
                '"' => {
                    out.push_str(&"\\".repeat(slashes * 2 + 1));
                    out.push('"');
                    slashes = 0;
                }
                other => {
                    out.push_str(&"\\".repeat(slashes));
                    slashes = 0;
                    out.push(other);
                }
            }
        }
        out.push_str(&"\\".repeat(slashes * 2));
        out.push('"');
        out
    }

    fn command_line(program: &str, args: &[&str]) -> String {
        let mut line = quote(program);
        for arg in args {
            line.push(' ');
            line.push_str(&quote(arg));
        }
        line
    }

    fn hr_error(what: &str, hr: i32) -> wasmtime::Error {
        wasmtime::format_err!("Plugin confinement: {what} failed (0x{:08x})", hr as u32)
    }

    fn grant(path: &Path, sid: PSID, inherit: bool) -> Result<()> {
        let name = wide(path.to_str().ok_or_else(|| wasmtime::format_err!("Plugin confinement: the folder's path isn't UTF-8"))?);
        unsafe {
            let mut old_dacl: *mut ACL = null_mut();
            let mut descriptor: PSECURITY_DESCRIPTOR = null_mut();
            let err = GetNamedSecurityInfoW(
                name.as_ptr(),
                SE_FILE_OBJECT,
                DACL_SECURITY_INFORMATION,
                null_mut(),
                null_mut(),
                &mut old_dacl,
                null_mut(),
                &mut descriptor,
            );
            if err != ERROR_SUCCESS {
                return Err(wasmtime::format_err!("Plugin confinement can't read the permissions of {} (error {err})", path.display()));
            }
            let mut trustee: TRUSTEE_W = zeroed();
            trustee.TrusteeForm = TRUSTEE_IS_SID;
            trustee.TrusteeType = TRUSTEE_IS_UNKNOWN;
            trustee.ptstrName = sid as *mut u16;
            let access = EXPLICIT_ACCESS_W {
                grfAccessPermissions: ACCESS,
                grfAccessMode: GRANT_ACCESS,
                grfInheritance: if inherit { SUB_CONTAINERS_AND_OBJECTS_INHERIT } else { 0 },
                Trustee: trustee,
            };
            let mut new_acl: *mut ACL = null_mut();
            let err = SetEntriesInAclW(1, &access, old_dacl, &mut new_acl);
            LocalFree(descriptor as HLOCAL);
            if err != ERROR_SUCCESS {
                return Err(wasmtime::format_err!("Plugin confinement can't prepare permissions for {} (error {err})", path.display()));
            }
            let err = SetNamedSecurityInfoW(
                name.as_ptr() as *mut u16,
                SE_FILE_OBJECT,
                DACL_SECURITY_INFORMATION,
                null_mut(),
                null_mut(),
                new_acl,
                null_mut(),
            );
            LocalFree(new_acl as HLOCAL);
            if err != ERROR_SUCCESS {
                return Err(wasmtime::format_err!("Plugin confinement can't allow {} (error {err})", path.display()));
            }
        }
        Ok(())
    }

    fn profile_name(folder: &Path) -> String {
        let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
        for byte in folder.to_string_lossy().as_bytes() {
            hash ^= u64::from(*byte);
            hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
        }
        format!("OpenMente.Plugin.{hash:016x}")
    }

    fn app_container(name: &str) -> Result<(PSID, bool)> {
        let name_w = wide(name);
        unsafe {
            let mut sid: PSID = null_mut();
            let hr = CreateAppContainerProfile(name_w.as_ptr(), name_w.as_ptr(), name_w.as_ptr(), null(), 0, &mut sid);
            if hr >= 0 {
                return Ok((sid, true));
            }
            // 0x800700B7: the profile was made for this folder before.
            if hr as u32 == 0x8007_00b7 {
                let hr = DeriveAppContainerSidFromAppContainerName(name_w.as_ptr(), &mut sid);
                if hr >= 0 {
                    return Ok((sid, false));
                }
                return Err(hr_error("deriving the AppContainer", hr));
            }
            Err(hr_error("making the AppContainer", hr))
        }
    }

    pub fn run(folder: &Path, program: &Path, args: &[&str]) -> Result<()> {
        let name = profile_name(folder);
        let (sid, made) = app_container(&name)?;
        let result = (|| -> Result<i32> {
            grant(folder, sid, true)?;
            // The runtime may already be readable to every AppContainer (Program Files, Windows). Grant where this user
            // can; a refused grant only leaves it less able to start, never more able to reach anything.
            if let Some(parent) = program.parent() {
                let _ = grant(parent, sid, true);
            }
            let _ = grant(program, sid, false);

            let program_text = program.to_str().ok_or_else(|| wasmtime::format_err!("Plugin confinement: the program's path isn't UTF-8"))?;
            let program_w = wide(program_text);
            let folder_w = wide(folder.to_str().ok_or_else(|| wasmtime::format_err!("Plugin confinement: the folder's path isn't UTF-8"))?);
            let mut line = wide(&command_line(program_text, args));
            let mut caps = SECURITY_CAPABILITIES {
                AppContainerSid: sid,
                Capabilities: null_mut::<SID_AND_ATTRIBUTES>(),
                CapabilityCount: 0,
                Reserved: 0,
            };
            unsafe {
                let stdin = GetStdHandle(STD_INPUT_HANDLE);
                let stdout = GetStdHandle(STD_OUTPUT_HANDLE);
                let mut stderr = GetStdHandle(STD_ERROR_HANDLE);
                let missing = |handle: windows_sys::Win32::Foundation::HANDLE| handle.is_null() || handle as isize == -1;
                if missing(stdin) || missing(stdout) {
                    return Err(wasmtime::format_err!("Plugin confinement: the worker has no standard input or output"));
                }
                if missing(stderr) {
                    stderr = stdout;
                }
                for handle in [stdin, stdout, stderr] {
                    SetHandleInformation(handle, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT);
                }
                let mut size = 0usize;
                InitializeProcThreadAttributeList(null_mut(), 1, 0, &mut size);
                let mut memory = vec![0u8; size];
                let list = memory.as_mut_ptr() as LPPROC_THREAD_ATTRIBUTE_LIST;
                if InitializeProcThreadAttributeList(list, 1, 0, &mut size) == 0 {
                    return Err(wasmtime::format_err!("Plugin confinement couldn't prepare its attributes (error {})", GetLastError()));
                }
                let updated = UpdateProcThreadAttribute(
                    list,
                    0,
                    PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES as usize,
                    &mut caps as *const SECURITY_CAPABILITIES as *const c_void,
                    size_of::<SECURITY_CAPABILITIES>(),
                    null_mut(),
                    null(),
                );
                if updated == 0 {
                    let error = GetLastError();
                    DeleteProcThreadAttributeList(list);
                    return Err(wasmtime::format_err!("Plugin confinement couldn't set its container (error {error})"));
                }
                let mut startup: STARTUPINFOEXW = zeroed();
                startup.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32;
                startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
                startup.StartupInfo.hStdInput = stdin;
                startup.StartupInfo.hStdOutput = stdout;
                startup.StartupInfo.hStdError = stderr;
                startup.lpAttributeList = list;
                let mut info: PROCESS_INFORMATION = zeroed();
                let started = CreateProcessW(
                    program_w.as_ptr(),
                    line.as_mut_ptr(),
                    null(),
                    null(),
                    1,
                    EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED,
                    null(),
                    folder_w.as_ptr(),
                    &startup.StartupInfo,
                    &mut info,
                );
                DeleteProcThreadAttributeList(list);
                if started == 0 {
                    return Err(wasmtime::format_err!("Plugin confinement couldn't start the worker (error {})", GetLastError()));
                }
                ResumeThread(info.hThread);
                CloseHandle(info.hThread);
                WaitForSingleObject(info.hProcess, INFINITE);
                let mut code: u32 = 1;
                GetExitCodeProcess(info.hProcess, &mut code);
                CloseHandle(info.hProcess);
                Ok(code as i32)
            }
        })();
        unsafe {
            if made {
                let name_w = wide(&name);
                DeleteAppContainerProfile(name_w.as_ptr());
            }
            FreeSid(sid);
        }
        std::process::exit(result?);
    }
}

#[cfg(target_os = "linux")]
pub fn run(folder: &Path, program: &Path, args: &[&str]) -> Result<()> {
    linux::run(folder, program, args)
}

#[cfg(windows)]
pub fn run(folder: &Path, program: &Path, args: &[&str]) -> Result<()> {
    windows::run(folder, program, args)
}

#[cfg(not(any(target_os = "linux", windows)))]
pub fn run(_folder: &Path, _program: &Path, _args: &[&str]) -> Result<()> {
    wasmtime::bail!("Plugin confinement isn't supported on this system.")
}
