use hdrhistogram::Histogram;
use indexmap::IndexMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::Mutex;

use kestrel_core::domain::{LatencyStats, LoadTestConfig, LoadTestSummary};
use kestrel_core::error::{KestrelError, Result};
use kestrel_core::ports::HttpExecutor;

/// Native Rust HTTP load testing engine with concurrent virtual users and HDR-histogram percentiles.
pub async fn run_load_test(
    config: &LoadTestConfig,
    http: Arc<dyn HttpExecutor>,
) -> Result<LoadTestSummary> {
    if config.virtual_users == 0 {
        return Err(KestrelError::Validation(
            "virtual_users must be at least 1".into(),
        ));
    }
    if config.request.url.trim().is_empty() {
        return Err(KestrelError::Validation("target URL cannot be empty".into()));
    }

    let vus = config.virtual_users.min(500);
    let max_requests = config.total_requests;
    let duration = Duration::from_secs(config.duration_secs.max(1));
    let ramp_up = Duration::from_secs(config.ramp_up_secs);

    let issued_counter = Arc::new(AtomicU64::new(0));
    let hist = Arc::new(Mutex::new(
        Histogram::<u64>::new_with_bounds(1, 60_000_000, 3)
            .map_err(|e| KestrelError::Internal(format!("histogram init error: {e}")))?,
    ));
    let status_counts = Arc::new(Mutex::new(IndexMap::<u16, u64>::new()));
    let error_counts = Arc::new(Mutex::new(IndexMap::<String, u64>::new()));
    let success_count = Arc::new(AtomicU64::new(0));
    let fail_count = Arc::new(AtomicU64::new(0));
    let total_bytes = Arc::new(AtomicU64::new(0));

    let start = Instant::now();
    let deadline = start + duration;
    let mut handles = Vec::with_capacity(vus);

    for vu_idx in 0..vus {
        let http = http.clone();
        let req = config.request.clone();
        let issued = issued_counter.clone();
        let hist = hist.clone();
        let status_counts = status_counts.clone();
        let error_counts = error_counts.clone();
        let success_count = success_count.clone();
        let fail_count = fail_count.clone();
        let total_bytes = total_bytes.clone();

        let stagger = if ramp_up.as_millis() > 0 && vus > 1 {
            Duration::from_millis((ramp_up.as_millis() as u64 * vu_idx as u64) / (vus as u64 - 1))
        } else {
            Duration::ZERO
        };

        handles.push(tokio::spawn(async move {
            if !stagger.is_zero() {
                tokio::time::sleep(stagger).await;
            }
            loop {
                if let Some(limit) = max_requests {
                    let n = issued.fetch_add(1, Ordering::Relaxed);
                    if n >= limit {
                        break;
                    }
                } else if Instant::now() >= deadline {
                    break;
                }

                let t0 = Instant::now();
                match http.execute(&req).await {
                    Ok(resp) => {
                        let micros = (t0.elapsed().as_micros() as u64).clamp(1, 60_000_000);
                        {
                            let mut h = hist.lock().await;
                            let _ = h.record(micros);
                        }
                        {
                            let mut sc = status_counts.lock().await;
                            *sc.entry(resp.status).or_insert(0) += 1;
                        }
                        total_bytes.fetch_add(resp.size.total_bytes as u64, Ordering::Relaxed);
                        if resp.status < 400 {
                            success_count.fetch_add(1, Ordering::Relaxed);
                        } else {
                            fail_count.fetch_add(1, Ordering::Relaxed);
                        }
                    }
                    Err(e) => {
                        let micros = (t0.elapsed().as_micros() as u64).clamp(1, 60_000_000);
                        {
                            let mut h = hist.lock().await;
                            let _ = h.record(micros);
                        }
                        {
                            let mut ec = error_counts.lock().await;
                            *ec.entry(e.to_string()).or_insert(0) += 1;
                        }
                        fail_count.fetch_add(1, Ordering::Relaxed);
                    }
                }
            }
        }));
    }

    for h in handles {
        let _ = h.await;
    }

    let elapsed_secs = start.elapsed().as_secs_f64().max(0.001);
    let ok = success_count.load(Ordering::Relaxed);
    let err = fail_count.load(Ordering::Relaxed);
    let total = ok + err;
    let bytes = total_bytes.load(Ordering::Relaxed);

    let h = hist.lock().await;
    let latency = if h.is_empty() {
        LatencyStats {
            min_ms: 0.0,
            mean_ms: 0.0,
            p50_ms: 0.0,
            p90_ms: 0.0,
            p95_ms: 0.0,
            p99_ms: 0.0,
            max_ms: 0.0,
        }
    } else {
        LatencyStats {
            min_ms: h.min() as f64 / 1000.0,
            mean_ms: h.mean() / 1000.0,
            p50_ms: h.value_at_quantile(0.50) as f64 / 1000.0,
            p90_ms: h.value_at_quantile(0.90) as f64 / 1000.0,
            p95_ms: h.value_at_quantile(0.95) as f64 / 1000.0,
            p99_ms: h.value_at_quantile(0.99) as f64 / 1000.0,
            max_ms: h.max() as f64 / 1000.0,
        }
    };

    let mut sc = status_counts.lock().await.clone();
    sc.sort_keys();
    let ec = error_counts.lock().await.clone();

    Ok(LoadTestSummary {
        target_url: config.request.url.clone(),
        method: config.request.method.to_string(),
        virtual_users: vus,
        elapsed_secs,
        total_requests: total,
        successful_requests: ok,
        failed_requests: err,
        error_rate_pct: if total == 0 {
            0.0
        } else {
            (err as f64 / total as f64) * 100.0
        },
        requests_per_sec: total as f64 / elapsed_secs,
        total_bytes_received: bytes,
        throughput_mb_per_sec: (bytes as f64 / (1024.0 * 1024.0)) / elapsed_secs,
        latency,
        status_counts: sc,
        error_counts: ec,
    })
}
