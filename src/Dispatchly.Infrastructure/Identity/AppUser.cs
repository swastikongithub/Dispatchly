using Dispatchly.Application;
using Microsoft.AspNetCore.Identity;

namespace Dispatchly.Infrastructure.Identity;

/// <summary>
/// An account (PLAN.md §3.3): an Identity user with one role and, for a customer or a rider, the
/// customer or rider they are. Customers sign up themselves; a dispatcher adds riders; dispatchers
/// are seeded. The user name is the email.
/// </summary>
public sealed class AppUser : IdentityUser<int>
{
    public Role Role { get; set; }
    public int? CustomerId { get; set; }
    public int? RiderId { get; set; }
}
