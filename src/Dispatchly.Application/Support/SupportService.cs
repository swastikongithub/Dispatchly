using Dispatchly.Application.Abstractions;
using Dispatchly.Domain.Orders;
using Dispatchly.Domain.Support;

namespace Dispatchly.Application.Support;

/// <summary>
/// The support chats on each order: one between its customer and the dispatchers, one between its
/// rider and the dispatchers. A customer sees only their own orders' chats and a rider only the
/// chats of orders they carry (anyone else's is 404, as with GET /orders/{code}); dispatchers see all.
/// </summary>
public sealed class SupportService(IDispatchStore store, IDispatchReader reader, ILiveEvents live, TimeProvider clock)
{
    /// <summary>How many chats the dispatchers' inbox lists.</summary>
    public const int InboxSize = 50;

    public async Task<IReadOnlyList<SupportMessageView>> ChatAsync(string code, SupportParty party, Viewer viewer, CancellationToken ct)
    {
        var order = (OrderCode.IsValid(code) ? await reader.OrderAsync(code, ct) : null) is { } found && CanSee(viewer, found, party)
            ? found
            : throw new NotFoundException($"Order {code} not found.");
        return [.. (await reader.SupportMessagesAsync(order.Id, party, ct)).Select(m => m.ToView(order.Code))];
    }

    /// <summary>Adds a message from the party or a dispatcher to the party's chat, and returns the whole chat.</summary>
    public async Task<IReadOnlyList<SupportMessageView>> SendAsync(
        string code, SupportParty party, Viewer viewer, string body, CancellationToken ct)
    {
        var sender = viewer.Role switch
        {
            Role.Dispatcher => SupportSender.Dispatcher,
            Role.Rider => SupportSender.Rider,
            _ => SupportSender.Customer,
        };
        IReadOnlyList<SupportMessage> added;
        await using (var transaction = await store.BeginTransactionAsync(ct))
        {
            // The order's lock lets one message in at a time, so only the first gets the automatic reply.
            var order = (OrderCode.IsValid(code) ? await store.LockOrderAsync(code, ct) : null) is { } found && CanSee(viewer, found, party)
                ? found
                : throw new NotFoundException($"Order {code} not found.");
            var chat = await reader.SupportMessagesAsync(order.Id, party, ct);
            added = SupportMessage.Send(order.Id, party, sender, body, chat.Count == 0, clock.GetUtcNow());
            foreach (var message in added)
            {
                store.Add(message);
            }
            await store.SaveChangesAsync(ct);
            await transaction.CommitAsync(ct);
        }
        await live.SupportMessagesAsync(code, added, ct);
        return await ChatAsync(code, party, viewer, ct);
    }

    /// <summary>The dispatchers' inbox: the chats with the most recent messages, newest first.</summary>
    public async Task<IReadOnlyList<SupportChat>> InboxAsync(CancellationToken ct) =>
        [.. (await reader.SupportChatsAsync(InboxSize, ct)).Select(c => c.Order.ToSupportChat(c.Last))];

    private static bool CanSee(Viewer viewer, Order order, SupportParty party) => viewer.Role switch
    {
        Role.Dispatcher => true,
        Role.Customer => party == SupportParty.Customer && viewer.CustomerId == order.CustomerId,
        Role.Rider => party == SupportParty.Rider && viewer.RiderId is { } id && id == order.RiderId,
        _ => false,
    };
}
