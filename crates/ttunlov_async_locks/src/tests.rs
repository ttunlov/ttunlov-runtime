use super::*;

fn opts(mode: LockMode, owner: &str) -> LockRequestOptions {
    LockRequestOptions {
        mode,
        if_available: false,
        steal: false,
        owner_id: owner.to_owned(),
        client_id: owner.to_owned(),
    }
}

#[test]
fn exclusive_and_shared_fifo_prevent_starvation() {
    let coordinator = LockCoordinator::new();
    let LockRequestOutcome::Granted { lock_id: r1, .. } =
        coordinator.request("db", opts(LockMode::Shared, "t1"))
    else {
        panic!("expected immediate shared grant");
    };
    let LockRequestOutcome::Granted { lock_id: r2, .. } =
        coordinator.request("db", opts(LockMode::Shared, "t2"))
    else {
        panic!("expected concurrent shared grant");
    };
    let LockRequestOutcome::Pending { request_id: w1 } =
        coordinator.request("db", opts(LockMode::Exclusive, "t3"))
    else {
        panic!("expected exclusive waiter");
    };
    // A later shared reader must wait behind the queued exclusive waiter.
    let LockRequestOutcome::Pending { request_id: r3 } =
        coordinator.request("db", opts(LockMode::Shared, "t4"))
    else {
        panic!("expected shared waiter behind exclusive");
    };

    coordinator.release(r1);
    assert_eq!(coordinator.poll_request(w1), LockPollStatus::Pending);
    coordinator.release(r2);

    let LockPollStatus::Granted { lock_id: w1_id, .. } = coordinator.poll_request(w1) else {
        panic!("expected exclusive grant after readers released");
    };
    assert_eq!(coordinator.poll_request(r3), LockPollStatus::Pending);

    coordinator.release(w1_id);
    assert!(matches!(
        coordinator.poll_request(r3),
        LockPollStatus::Granted { .. }
    ));
}

#[test]
fn if_available_steal_cancel_and_dead_holder_cleanup() {
    let coordinator = LockCoordinator::new();
    let LockRequestOutcome::Granted { lock_id: h1, .. } =
        coordinator.request("res", opts(LockMode::Exclusive, "fork-dead"))
    else {
        panic!("expected initial grant");
    };
    assert_eq!(
        coordinator.request(
            "res",
            LockRequestOptions {
                if_available: true,
                ..opts(LockMode::Exclusive, "main")
            }
        ),
        LockRequestOutcome::Unavailable
    );

    let LockRequestOutcome::Pending { request_id: waiter } =
        coordinator.request("res", opts(LockMode::Exclusive, "worker-2"))
    else {
        panic!("expected waiter");
    };
    let LockRequestOutcome::Pending {
        request_id: cancelled,
    } = coordinator.request("res", opts(LockMode::Exclusive, "worker-3"))
    else {
        panic!("expected cancelled waiter");
    };
    coordinator.cancel_request(cancelled);
    assert_eq!(coordinator.poll_request(cancelled), LockPollStatus::Aborted);
    assert_eq!(coordinator.poll_request(999_999), LockPollStatus::Aborted);
    assert_eq!(coordinator.query().pending.len(), 1);

    // Simulate dead forked child holding h1.
    coordinator.release_all_for_owner("fork-dead");
    assert!(matches!(
        coordinator.poll_request(waiter),
        LockPollStatus::Granted { .. }
    ));
    // Releasing stale evicted lock id is a safe no-op.
    coordinator.release(h1);

    // Steal forcibly takes over.
    let LockRequestOutcome::Granted {
        lock_id: stolen, ..
    } = coordinator.request(
        "res",
        LockRequestOptions {
            steal: true,
            ..opts(LockMode::Exclusive, "main")
        },
    )
    else {
        panic!("expected steal grant");
    };
    assert_eq!(coordinator.query().held.len(), 1);
    assert_eq!(coordinator.query().held[0].client_id, "main");
    coordinator.release(stolen);
    assert_eq!(coordinator.query().held, Vec::new());
}
