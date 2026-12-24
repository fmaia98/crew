use std::{
    fs::{self, File, OpenOptions, TryLockError},
    io,
    path::Path,
};

pub fn acquire(directory: &Path, port: u16) -> io::Result<Option<File>> {
    fs::create_dir_all(directory)?;
    let file = OpenOptions::new().create(true).append(true).open(directory.join(format!("window-{port}.lock")))?;
    match file.try_lock() {
        Ok(()) => Ok(Some(file)),
        Err(TryLockError::WouldBlock) => Ok(None),
        Err(TryLockError::Error(error)) => Err(error),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_window_per_port_until_the_lock_is_released() {
        let directory = std::env::temp_dir().join(format!("crew-instance-test-{}", std::process::id()));
        let current = acquire(&directory, 49152).unwrap().unwrap();
        assert!(acquire(&directory, 49152).unwrap().is_none());
        assert!(acquire(&directory, 49153).unwrap().is_some());

        drop(current);
        assert!(acquire(&directory, 49152).unwrap().is_some());
        fs::remove_dir_all(directory).unwrap();
    }
}
