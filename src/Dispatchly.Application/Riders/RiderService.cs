using Dispatchly.Application.Abstractions;
using Dispatchly.Domain.Dispatch;
using Dispatchly.Domain.Geo;
using Dispatchly.Domain.Orders;

namespace Dispatchly.Application.Riders;

/// <summary>The rider app's use cases. Each mutation locks the rider's order, then the rider.</summary>
public sealed class RiderService(
    IDispatchStore store,
    IDispatchReader reader,
    ILiveEvents live,
    IRoutePlanner routes,
    ILivePositions positions,
    DispatchPolicy policy,
    TimeProvider clock)
{
    public async Task<RiderTaskView> GetTaskAsync(int riderId, CancellationToken ct) =>
        await RiderTaskViews.BuildAsync(reader, positions, policy, clock, riderId, ct) ?? throw new NotFoundException($"Rider {riderId} not found.");

    public async Task<RiderTaskView> SetOnlineAsync(int riderId, bool online, CancellationToken ct)
    {
        await using (var transaction = await store.BeginTransactionAsync(ct))
        {
            var (rider, _) = await LockAsync(riderId, ct);
            if (online)
            {
                rider.GoOnline(clock.GetUtcNow());
            }
            else
            {
                rider.GoOffline();
            }
            await store.SaveChangesAsync(ct);
            await transaction.CommitAsync(ct);
        }
        return await GetTaskAsync(riderId, ct);
    }

    public async Task<RiderTaskView> ConfirmPickupAsync(int riderId, CancellationToken ct)
    {
        Order order;
        await using (var transaction = await store.BeginTransactionAsync(ct))
        {
            (_, var task) = await LockAsync(riderId, ct);
            order = task ?? throw new ConflictException("no_task", "You don't have a task to pick up.");
            order.ConfirmPickup(policy, clock.GetUtcNow());
            await store.SaveChangesAsync(ct);
            await transaction.CommitAsync(ct);
        }
        await live.OrderChangedAsync(order, ct);
        return await GetTaskAsync(riderId, ct);
    }

    /// <summary>Completes the delivery with the customer's 4-digit code (PLAN.md §5.4).</summary>
    public async Task<DeliveryResult> DeliverAsync(int riderId, string code, CancellationToken ct)
    {
        Order order;
        await using (var transaction = await store.BeginTransactionAsync(ct))
        {
            (_, var task) = await LockAsync(riderId, ct);
            order = task ?? throw new ConflictException("no_task", "You don't have a task to deliver.");
            order.Deliver(code, clock.GetUtcNow());
            await store.SaveChangesAsync(ct);
            await transaction.CommitAsync(ct);
        }
        await live.OrderChangedAsync(order, ct);
        var view = await GetTaskAsync(riderId, ct);
        return new DeliveryResult(order.Code, order.RiderPayPaise, view.Rider);
    }

    /// <summary>
    /// A new GPS position (the mobile app; the simulator calls this directly). Every one goes to the
    /// live positions. The database gets it while the rider is on a delivery, and a free rider's
    /// every <see cref="DispatchPolicy.FreeRiderSaveInterval"/>. On a delivery, notes arrival at the
    /// restaurant and leaving it with the food, refreshes the order's ETA, and gives the rider a new
    /// way when they've left theirs (§3.8).
    /// </summary>
    public async Task UpdateLocationAsync(int riderId, LocationUpdate update, CancellationToken ct)
    {
        var now = clock.GetUtcNow();
        var location = new GeoPoint(update.Lat, update.Lng);
        // From where they were last seen to here: that's their heading, unless the fix gives one.
        var seen = await reader.RiderAsync(riderId, ct) ?? throw new NotFoundException($"Rider {riderId} not found.");
        var savedAt = seen.LastSeenAt;
        await positions.LatestAsync([seen], ct);
        seen.MoveTo(location, update.Bearing, now);
        await positions.SetAsync(riderId, new RiderFix(seen.Location, seen.Bearing, now), ct);
        if (!seen.IsBusy && now - savedAt < policy.FreeRiderSaveInterval)
        {
            return;
        }

        Order? changed = null;
        (GeoPoint From, GeoPoint To)? wanted = null;
        await using (var transaction = await store.BeginTransactionAsync(ct))
        {
            var (rider, task) = await LockAsync(riderId, ct);
            rider.MoveTo(location, seen.Bearing, now);
            if (task is not null)
            {
                var before = (task.Status, rider.Status);
                task.RiderMoved(policy, now);
                if ((task.Status, rider.Status) != before)
                {
                    changed = task;
                }
                wanted = task.WayWanted(policy);
            }
            await store.SaveChangesAsync(ct);
            await transaction.CommitAsync(ct);
        }
        // Routing is asked outside the transaction, so a slow answer holds no locks.
        if (wanted is { } way && await ReplanAsync(riderId, way, ct) is { } replanned)
        {
            changed = replanned;
        }
        if (changed is not null)
        {
            await live.OrderChangedAsync(changed, ct);
        }
    }

    /// <summary>The rider's new way, if they still want it once it's planned. Null when they don't.</summary>
    private async Task<Order?> ReplanAsync(int riderId, (GeoPoint From, GeoPoint To) way, CancellationToken ct)
    {
        var plan = await routes.PlanAsync(way.From, way.To, ct);
        await using var transaction = await store.BeginTransactionAsync(ct);
        var (_, task) = await LockAsync(riderId, ct);
        // Picked up, delivered or reassigned meanwhile: that leg is gone, and so is this way.
        if (task?.WayWanted(policy) is not { } still || still.To != way.To)
        {
            return null;
        }
        task.Replan(plan, policy, clock.GetUtcNow());
        await store.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        return task;
    }

    private async Task<(Domain.Riders.Rider Rider, Order? Task)> LockAsync(int riderId, CancellationToken ct) =>
        await store.LockRiderWithTaskAsync(riderId, ct) ?? throw new NotFoundException($"Rider {riderId} not found.");
}

/// <summary>The rider app's view of a rider: for <c>GET /rider/task</c> and the rider's live messages.</summary>
internal static class RiderTaskViews
{
    /// <summary>The rider's day and current task, or null when there's no such rider.</summary>
    public static async Task<RiderTaskView?> BuildAsync(
        IDispatchReader reader, ILivePositions positions, DispatchPolicy policy, TimeProvider clock, int riderId, CancellationToken ct)
    {
        if (await reader.RiderAsync(riderId, ct) is not { } rider)
        {
            return null;
        }
        await positions.LatestAsync([rider], ct);
        var task = await reader.RiderTaskAsync(riderId, ct);
        var (trips, earned) = await reader.RiderEarningsAsync(riderId, policy.StartOfCityDay(clock.GetUtcNow()), ct);
        return new RiderTaskView(rider.ToSelf(trips, earned), task?.ToTask());
    }
}
