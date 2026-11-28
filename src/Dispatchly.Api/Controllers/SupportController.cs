using Dispatchly.Api.Auth;
using Dispatchly.Application;
using Dispatchly.Application.Support;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Dispatchly.Api.Controllers;

/// <summary>Support chat: the customer and the dispatchers, about one order.</summary>
[ApiController]
[Route("api/v1")]
public sealed class SupportController(SupportService support) : ControllerBase
{
    /// <summary>The dispatchers' inbox: the 50 chats with the latest messages, newest first.</summary>
    [HttpGet("support")]
    [Authorize(Roles = nameof(Role.Dispatcher))]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public Task<IReadOnlyList<SupportChat>> Inbox(CancellationToken ct) =>
        support.InboxAsync(ct);

    /// <summary>The order's support chat, oldest message first. Customers see only their own orders'.</summary>
    [HttpGet("orders/{code}/support")]
    [Authorize(Roles = $"{nameof(Role.Dispatcher)},{nameof(Role.Customer)}")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public Task<IReadOnlyList<SupportMessageView>> Chat(string code, CancellationToken ct) =>
        support.ChatAsync(code, User.ToViewer(), ct);

    /// <summary>
    /// Writes to the order's support chat and returns the whole chat. The customer's first message
    /// gets an automatic reply.
    /// </summary>
    [HttpPost("orders/{code}/support")]
    [Authorize(Roles = $"{nameof(Role.Dispatcher)},{nameof(Role.Customer)}")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public Task<IReadOnlyList<SupportMessageView>> Send(string code, SendSupportMessageRequest request, CancellationToken ct) =>
        support.SendAsync(code, User.ToViewer(), request.Body, ct);
}
