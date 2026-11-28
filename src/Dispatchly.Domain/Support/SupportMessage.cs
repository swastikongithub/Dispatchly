namespace Dispatchly.Domain.Support;

public enum SupportSender
{
    Customer,
    Dispatcher,
    /// <summary>The server, acknowledging a customer's first message.</summary>
    Automatic,
}

/// <summary>One message in an order's support chat, between its customer and the dispatchers.</summary>
public sealed class SupportMessage
{
    public const int MaxLength = 500;

    /// <summary>Sent once, after the customer's first message, so they know it arrived.</summary>
    public const string AutomaticReply = "Thanks, we’ve got your message. A dispatcher will reply here.";

    private SupportMessage()
    {
    }

    public int Id { get; private set; }
    public int OrderId { get; private set; }
    public SupportSender Sender { get; private set; }
    public string Body { get; private set; } = "";
    public DateTimeOffset At { get; private set; }

    /// <summary>
    /// What one message adds to the order's chat: the message, then the automatic reply when it's
    /// the customer opening a chat nobody has written in yet.
    /// </summary>
    public static IReadOnlyList<SupportMessage> Send(
        int orderId, SupportSender sender, string body, bool chatIsEmpty, DateTimeOffset now)
    {
        ArgumentOutOfRangeException.ThrowIfEqual(sender, SupportSender.Automatic);
        var text = body.Trim();
        if (text.Length is 0 or > MaxLength)
        {
            throw new DomainException("invalid_message", $"A message is 1 to {MaxLength} characters.");
        }
        var message = new SupportMessage { OrderId = orderId, Sender = sender, Body = text, At = now };
        if (sender != SupportSender.Customer || !chatIsEmpty)
        {
            return [message];
        }
        return [message, new SupportMessage { OrderId = orderId, Sender = SupportSender.Automatic, Body = AutomaticReply, At = now }];
    }
}
