using Dispatchly.Domain;
using Dispatchly.Domain.Support;

namespace Dispatchly.UnitTests.Domain;

public sealed class SupportMessageTests
{
    private static readonly DateTimeOffset Now = Build.Now;

    [Fact]
    public void The_customer_opening_a_chat_gets_one_automatic_reply()
    {
        var added = SupportMessage.Send(7, SupportParty.Customer, SupportSender.Customer, "  Where is my order?  ", chatIsEmpty: true, Now);

        Assert.Equal(
            [(SupportSender.Customer, "Where is my order?"), (SupportSender.Automatic, SupportMessage.AutomaticReply)],
            added.Select(m => (m.Sender, m.Body)));
        Assert.All(added, m => Assert.Equal((7, Now), (m.OrderId, m.At)));
    }

    [Fact]
    public void Later_messages_and_dispatchers_get_no_automatic_reply()
    {
        Assert.Single(SupportMessage.Send(7, SupportParty.Customer, SupportSender.Customer, "Still there?", chatIsEmpty: false, Now));
        var opened = Assert.Single(SupportMessage.Send(7, SupportParty.Customer, SupportSender.Dispatcher, "Hi, how can we help?", chatIsEmpty: true, Now));
        Assert.Equal(SupportSender.Dispatcher, opened.Sender);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    public void A_message_has_text(string body)
    {
        var error = Assert.Throws<DomainException>(() => SupportMessage.Send(7, SupportParty.Customer, SupportSender.Customer, body, true, Now));

        Assert.Equal("invalid_message", error.Code);
    }

    [Fact]
    public void A_message_is_at_most_500_characters_once_trimmed()
    {
        var longest = new string('a', SupportMessage.MaxLength);

        Assert.Equal(longest, SupportMessage.Send(7, SupportParty.Customer, SupportSender.Customer, $" {longest} ", false, Now)[0].Body);
        Assert.Throws<DomainException>(() => SupportMessage.Send(7, SupportParty.Customer, SupportSender.Customer, longest + "a", false, Now));
    }

    [Fact]
    public void The_rider_opening_their_chat_gets_one_automatic_reply_too()
    {
        var added = SupportMessage.Send(7, SupportParty.Rider, SupportSender.Rider, "The café is closed", chatIsEmpty: true, Now);

        Assert.Equal([SupportSender.Rider, SupportSender.Automatic], added.Select(m => m.Sender));
        Assert.All(added, m => Assert.Equal(SupportParty.Rider, m.Party));
        Assert.Single(SupportMessage.Send(7, SupportParty.Rider, SupportSender.Dispatcher, "On it", chatIsEmpty: true, Now));
    }

    [Fact]
    public void The_customer_and_the_rider_write_only_in_their_own_chat()
    {
        Assert.Throws<ArgumentOutOfRangeException>(() => SupportMessage.Send(7, SupportParty.Rider, SupportSender.Customer, "Hi", true, Now));
        Assert.Throws<ArgumentOutOfRangeException>(() => SupportMessage.Send(7, SupportParty.Customer, SupportSender.Rider, "Hi", true, Now));
    }

    [Fact]
    public void Only_the_server_sends_automatic_replies()
    {
        Assert.Throws<ArgumentOutOfRangeException>(() => SupportMessage.Send(7, SupportParty.Customer, SupportSender.Automatic, "Hi", true, Now));
    }
}
