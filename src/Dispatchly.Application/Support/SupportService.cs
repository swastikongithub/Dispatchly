using Dispatchly.Application.Abstractions;
using Dispatchly.Domain.Orders;
using Dispatchly.Domain.Support;

namespace Dispatchly.Application.Support;

/// <summary>
/// The support chat on each order, between its customer and the dispatchers. A customer sees only
/// their own orders' chats (anyone else's is 404, as with GET /orders/{code}); dispatchers see all.
/// </summary>
public sealed class SupportService(IDispatchStore store, IDispatchReader reader, ILiveEvents live, TimeProvider clock)
{
    /// <summary>How many chats the dispatchers' inbox lists.</summary>
    public const int InboxSize = 50;

    public async Task<IReadOnlyList<SupportMessageView>> ChatAsync(string code, Viewer viewer, CancellationToken ct)
    {
        var order = (OrderCode.IsValid(code) ? await reader.OrderAsync(code, ct) : null) is { } found && CanSee(viewer, found)
            ? found
            : throw new NotFoundException($"Order {code} not found.");
        return [.. (await reader.SupportMessagesAsync(order.Id, ct)).Select(m => m.ToView(order.Code))];
    }

    /// <summary>Adds a message from the customer or a dispatcher, and returns the whole chat.</summary>
    public async Task<IReadOnlyList<SupportMessageView>> SendAsync(string code, Viewer viewer, string body, CancellationToken ct)
    {
        var sender = viewer.Role == Role.Dispatcher ? SupportSender.Dispatcher : SupportSender.Customer;
        IReadOnlyList<SupportMessage> added;
        await using (var transaction = await store.BeginTransactionAsync(ct))
        {
            // The order's lock lets one message in at a time, so only the first gets the automatic reply.
            var order = (OrderCode.IsValid(code) ? await store.LockOrderAsync(code, ct) : null) is { } found && CanSee(viewer, found)
                ? found
                : throw new NotFoundException($"Order {code} not found.");
            var chat = await reader.SupportMessagesAsync(order.Id, ct);
            added = SupportMessage.Send(order.Id, sender, body, chat.Count == 0, clock.GetUtcNow());
            foreach (var message in added)
            {
                store.Add(message);
            }
            await store.SaveChangesAsync(ct);
            await transaction.CommitAsync(ct);
        }
        await live.SupportMessagesAsync(code, added, ct);
        return await ChatAsync(code, viewer, ct);
    }

    /// <summary>The dispatchers' inbox: the chats with the most recent messages, newest first.</summary>
    public async Task<IReadOnlyList<SupportChat>> InboxAsync(CancellationToken ct) =>
        [.. (await reader.SupportChatsAsync(InboxSize, ct)).Select(c => c.Order.ToSupportChat(c.Last))];

    private static bool CanSee(Viewer viewer, Order order) =>
        viewer.Role == Role.Dispatcher || (viewer.Role == Role.Customer && viewer.CustomerId == order.CustomerId);
}
