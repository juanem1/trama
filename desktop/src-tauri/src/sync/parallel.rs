//! Runs independent work on a few threads, and hands the results to the calling one.

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc;
use std::thread;

/// Runs `work` on every item, at most `limit` at a time, starting them in order. `done` gets each
/// result as it finishes, on the calling thread. After a result that is `fatal`, no more items
/// start, but the ones already running finish and reach `done`.
pub fn for_each<T: Sync, R: Send>(
    items: &[T],
    limit: usize,
    work: impl Fn(&T) -> R + Sync,
    fatal: impl Fn(&R) -> bool + Sync,
    mut done: impl FnMut(&T, R),
) {
    let next = AtomicUsize::new(0);
    let stop = AtomicBool::new(false);
    thread::scope(|scope| {
        let (tx, rx) = mpsc::channel();
        for _ in 0..limit.min(items.len()) {
            let tx = tx.clone();
            let (next, stop, work, fatal) = (&next, &stop, &work, &fatal);
            scope.spawn(move || {
                while !stop.load(Ordering::SeqCst) {
                    let Some(item) = items.get(next.fetch_add(1, Ordering::SeqCst)) else { break };
                    let result = work(item);
                    if fatal(&result) {
                        stop.store(true, Ordering::SeqCst);
                    }
                    if tx.send((item, result)).is_err() {
                        break;
                    }
                }
            });
        }
        drop(tx);
        for (item, result) in rx {
            done(item, result);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Barrier;
    use std::time::Duration;

    #[test]
    fn runs_every_item_once_and_never_exceeds_the_limit() {
        let items: Vec<usize> = (0..24).collect();
        let running = AtomicUsize::new(0);
        let peak = AtomicUsize::new(0);
        // Only opens once 6 items run at the same time.
        let barrier = Barrier::new(6);
        let mut seen = Vec::new();
        for_each(
            &items,
            6,
            |item| {
                peak.fetch_max(running.fetch_add(1, Ordering::SeqCst) + 1, Ordering::SeqCst);
                barrier.wait();
                running.fetch_sub(1, Ordering::SeqCst);
                *item
            },
            |_| false,
            |_, result| seen.push(result),
        );
        seen.sort();
        assert_eq!(seen, items);
        assert_eq!(peak.load(Ordering::SeqCst), 6);
    }

    #[test]
    fn a_fatal_result_stops_new_items_but_keeps_the_running_ones() {
        let items: Vec<usize> = (0..100).collect();
        let started = Barrier::new(3);
        let failed = AtomicBool::new(false);
        let mut seen = Vec::new();
        for_each(
            &items,
            3,
            |item| {
                if *item < 3 {
                    started.wait();
                }
                // Items 1 and 2 are still running when item 0 fails.
                while *item != 0 && !failed.load(Ordering::SeqCst) {
                    thread::yield_now();
                }
                if *item != 0 {
                    thread::sleep(Duration::from_millis(50));
                }
                *item
            },
            |result| {
                if *result == 0 {
                    failed.store(true, Ordering::SeqCst);
                }
                *result == 0
            },
            |_, result| seen.push(result),
        );
        seen.sort();
        assert_eq!(seen, vec![0, 1, 2]);
    }
}
