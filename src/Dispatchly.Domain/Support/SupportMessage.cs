namespace Dispatchly.Domain.Support;

public enum SupportSender
{
    Customer,
    Dispatcher,
    /// <summary>The server, acknowledging the customer's or the rider's first message.</summary>
    Automatic,
    Rider,
}

/// <summary>Who the dispatchers are talking with: each order has a chat with each.</summary>
public enum SupportParty
{
    Customer,
    Rider,
}

/// <summary>One message in one of an order's support chats: the customer's or the rider's, with the dispatchers.</summary>
public sealed class SupportMessage
{
    public const int MaxLength = 500;

    /// <summary>Sent once, after the customer's or the rider's first message, so they know it arrived.</summary>
    public const string AutomaticReply = "Thanks, we’ve got your message. A dispatcher will reply here.";

    private SupportMessage()
    {
    }

    public int Id { get; private set; }
    public int OrderId { get; private set; }
    public SupportParty Party { get; private set; }
    public SupportSender Sender { get; private set; }
    public string Body { get; private set; } = "";
    public DateTimeOffset At { get; private set; }

    /// <summary>
    /// What one message adds to the order's chat with <paramref name="party"/>: the message, then
    /// the automatic reply when it's that party opening a chat nobody has written in yet.
    /// </summary>
    public static IReadOnlyList<SupportMessage> Send(
        int orderId, SupportParty party, SupportSender sender, string body, bool chatIsEmpty, DateTimeOffset now)
    {
        // Dispatchers write in either chat; the customer and the rider only in their own.
        var own = sender == SupportSender.Dispatcher
            || (sender == SupportSender.Customer && party == SupportParty.Customer)
            || (sender == SupportSender.Rider && party == SupportParty.Rider);
        if (!own)
        {
            throw new ArgumentOutOfRangeException(nameof(sender), sender, $"Can't write in the {party} chat.");
        }
        var text = body.Trim();
        if (text.Length is 0 or > MaxLength)
        {
            throw new DomainException("invalid_message", $"A message is 1 to {MaxLength} characters.");
        }
        var message = new SupportMessage { OrderId = orderId, Party = party, Sender = sender, Body = text, At = now };
        if (sender == SupportSender.Dispatcher || !chatIsEmpty)
        {
            return [message];
        }
        return [message, new SupportMessage { OrderId = orderId, Party = party, Sender = SupportSender.Automatic, Body = AutomaticReply, At = now }];
    }
}
