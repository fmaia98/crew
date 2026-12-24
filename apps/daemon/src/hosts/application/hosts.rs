use std::sync::Arc;
use std::time::Duration;

use serde_json::json;
use sysinfo::{Disks, ProcessRefreshKind, System, UpdateKind};

use crate::app::App;
use crate::hosts::infra::hosts::local_name;

const SAMPLE_SECS: u64 = 3;

const HISTORY: usize = (3600 / SAMPLE_SECS) as usize;

pub async fn run(app: Arc<App>, mut restored_priority: Vec<String>) {
    let mut sys = System::new();
    sys.refresh_cpu();
    loop {
        tokio::time::sleep(Duration::from_secs(SAMPLE_SECS)).await;
        sys.refresh_cpu();
        sys.refresh_memory();
        sys.refresh_processes_specifics(
            ProcessRefreshKind::new().with_cpu().with_memory().with_cmd(UpdateKind::OnlyIfNotSet).with_cwd(UpdateKind::OnlyIfNotSet),
        );

        let injected = app.pressure.injected();
        let cpu = injected.cpu.unwrap_or_else(|| sys.global_cpu_info().cpu_usage());
        let cores = sys.cpus().len();
        let load = injected.load.unwrap_or_else(|| System::load_average().one);
        let mem_total = sys.total_memory();
        let mem_used = match injected.mem_free {
            Some(free) => mem_total.saturating_sub(free),
            None => sys.used_memory().min(mem_total),
        };
        let swap_total = injected.swap_total.unwrap_or_else(|| sys.total_swap());
        let swap_used = injected.swap_used.unwrap_or_else(|| sys.used_swap()).min(swap_total);

        let disks = Disks::new_with_refreshed_list();
        let disk = disks
            .iter()
            .find(|d| d.mount_point().to_str() == Some("/System/Volumes/Data"))
            .or_else(|| disks.iter().find(|d| d.mount_point().to_str() == Some("/")));
        let (disk_total, disk_used) = disk.map(|d| (d.total_space(), d.total_space().saturating_sub(d.available_space()))).unwrap_or((0, 0));

        let history: Vec<f32> = {
            let mut h = app.cpu_history.lock().unwrap();
            h.push_back(cpu);
            while h.len() > HISTORY {
                h.pop_front();
            }
            h.iter().copied().collect()
        };

        let mut host = json!({
            "id": "local",
            "name": local_name(),
            "cpu": cpu,
            "cores": cores,
            "load": load,
            "memUsed": mem_used,
            "memTotal": mem_total,
            "diskUsed": disk_used,
            "diskTotal": disk_total,
            "cpuHistory": history,
        });
        let readings = crate::hosts::domain::pressure::Readings {
            cpu,
            load,
            cores,
            mem_used,
            mem_total,
            mem_free: mem_total - mem_used,
            swap_used,
            swap_total,
            cpu_injected: injected.cpu.is_some(),
            swap_injected: injected.swap_used.is_some() || injected.swap_total.is_some(),
        };
        let guarded = crate::hosts::application::guard::sample(&app, &sys, &readings, &injected);
        for sid in restored_priority.drain(..) {
            let app = app.clone();
            tokio::spawn(async move { crate::sessions::start_queued(&app, &sid).await });
        }
        if let (Some(host), Some(extra)) = (host.as_object_mut(), guarded.as_object()) {
            host.extend(extra.clone());
        }
        *app.host.lock().unwrap() = host.clone();
        app.broadcast(json!({ "op": "host", "host": host }));
    }
}
