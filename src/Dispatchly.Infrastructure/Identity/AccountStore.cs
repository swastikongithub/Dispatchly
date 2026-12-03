using Dispatchly.Application;
using Dispatchly.Domain;
using Dispatchly.Domain.Customers;
using Dispatchly.Domain.Riders;
using Dispatchly.Infrastructure.Data;
using Dispatchly.Infrastructure.Seeding;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace Dispatchly.Infrastructure.Identity;

/// <summary>Who an account signs in as: what goes into their token.</summary>
public sealed record Account(int UserId, Role Role, string Name, int? CustomerId, int? RiderId);

/// <summary>A Google account, from an ID token Google issued for our client.</summary>
public sealed record GoogleIdentity(string Subject, string Email, bool EmailVerified, string? Name);

/// <summary>The rider a dispatcher adds, with the email and password they'll sign in with.</summary>
public sealed record NewRider(string Name, string Email, string Password, string Phone, string Vehicle, string Plate);

/// <summary>
/// Accounts (PLAN.md §3.3) on Identity's user store. A customer's account and their customer, or
/// a rider's and their rider, are saved in one transaction.
/// </summary>
public sealed class AccountStore(DispatchlyDbContext db, UserManager<AppUser> users, TimeProvider clock)
{
    public const string GoogleProvider = "Google";

    /// <summary>The shortest password an account takes (the sign-up form says so too).</summary>
    public const int MinPasswordLength = 8;

    private const string Dispatcher = "Dispatcher";

    /// <summary>Sign up: a customer with an email and a password, and their phone number if they gave one.</summary>
    public async Task<Account> RegisterCustomerAsync(string name, string email, string password, string? phone, CancellationToken ct)
    {
        var customer = new Customer(name.Trim(), "", []);
        if (!string.IsNullOrWhiteSpace(phone))
        {
            customer.ChangePhone(phone);
        }
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        db.Customers.Add(customer);
        await db.SaveChangesAsync(ct);
        var user = NewUser(email, Role.Customer, customerId: customer.Id);
        Check(await users.CreateAsync(user, password));
        await transaction.CommitAsync(ct);
        return new Account(user.Id, Role.Customer, customer.Name, customer.Id, null);
    }

    /// <summary>Sign in with an email and a password. Five wrong passwords in a row lock the account for 5 minutes.</summary>
    public async Task<Account> SignInAsync(string email, string password, CancellationToken ct)
    {
        var user = await users.FindByEmailAsync(email.Trim());
        if (user is null)
        {
            throw WrongCredentials();
        }
        if (await users.IsLockedOutAsync(user))
        {
            throw new SignInException("too_many_attempts", "Too many wrong passwords. Try again in a few minutes.");
        }
        if (!await users.CheckPasswordAsync(user, password))
        {
            await users.AccessFailedAsync(user);
            throw WrongCredentials();
        }
        await users.ResetAccessFailedCountAsync(user);
        return await AccountAsync(user, ct);
    }

    /// <summary>
    /// Sign in with Google. A Google account seen before signs into the same account; a new one
    /// with the email of an account (a rider a dispatcher added, say) signs into that account; any
    /// other becomes a new customer, without a phone number yet.
    /// </summary>
    public async Task<Account> GoogleAsync(GoogleIdentity google, CancellationToken ct)
    {
        var user = await users.FindByLoginAsync(GoogleProvider, google.Subject);
        if (user is null)
        {
            if (!google.EmailVerified)
            {
                throw new SignInException("google_email_unverified", "Verify your email with Google first, or sign up with your email.");
            }
            await using var transaction = await db.Database.BeginTransactionAsync(ct);
            user = await users.FindByEmailAsync(google.Email);
            if (user is null)
            {
                var customer = new Customer(GoogleName(google), "", []);
                db.Customers.Add(customer);
                await db.SaveChangesAsync(ct);
                user = NewUser(google.Email, Role.Customer, customerId: customer.Id);
                user.EmailConfirmed = true;
                Check(await users.CreateAsync(user));
            }
            else if (!user.EmailConfirmed)
            {
                // Anyone can sign up with any email, so a password set before the owner proved the
                // email is theirs isn't theirs: Google is their way in from now on.
                if (await users.HasPasswordAsync(user))
                {
                    Check(await users.RemovePasswordAsync(user));
                }
                user.EmailConfirmed = true;
                Check(await users.UpdateAsync(user));
            }
            Check(await users.AddLoginAsync(user, new UserLoginInfo(GoogleProvider, google.Subject, GoogleProvider)));
            await transaction.CommitAsync(ct);
        }
        return await AccountAsync(user, ct);
    }

    /// <summary>A dispatcher adds a rider, off shift, and the account they'll sign in with.</summary>
    public async Task<Account> AddRiderAsync(NewRider rider, CancellationToken ct)
    {
        var phone = PhoneNumber.Normalize(rider.Phone) ?? throw new DomainException("invalid_phone", "Enter a 10-digit mobile number.");
        var added = new Rider(
            rider.Name.Trim(),
            phone,
            rider.Vehicle.Trim(),
            rider.Plate.Trim().ToUpperInvariant(),
            DelhiCanon.Areas["Connaught Place"],
            clock.GetUtcNow());
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        db.Riders.Add(added);
        await db.SaveChangesAsync(ct);
        // The dispatcher vouches for the email.
        var user = NewUser(rider.Email, Role.Rider, riderId: added.Id);
        user.EmailConfirmed = true;
        Check(await users.CreateAsync(user, rider.Password));
        await transaction.CommitAsync(ct);
        return new Account(user.Id, Role.Rider, added.Name, null, added.Id);
    }

    /// <summary>
    /// The seeded dispatcher (dispatchers don't sign up): created with this email and password if
    /// there's no account with the email yet, and left as it is if there is.
    /// </summary>
    public async Task EnsureDispatcherAsync(string email, string password)
    {
        if (await users.FindByEmailAsync(email) is { } existing)
        {
            if (existing.Role != Role.Dispatcher)
            {
                throw new InvalidOperationException($"The seeded dispatcher's email belongs to a {existing.Role} account.");
            }
            return;
        }
        var user = NewUser(email, Role.Dispatcher);
        user.EmailConfirmed = true;
        Check(await users.CreateAsync(user, password));
    }

    /// <summary>
    /// How to reach whoever is signed in: their account's email (none in a demo session) and the
    /// phone number on their customer or rider (none for a dispatcher, or a customer yet to add one).
    /// </summary>
    public async Task<(string? Email, string? Phone)> ContactAsync(int? userId, int? customerId, int? riderId, CancellationToken ct)
    {
        var email = userId is { } id ? await db.Users.Where(u => u.Id == id).Select(u => u.Email).SingleOrDefaultAsync(ct) : null;
        var phone = customerId is { } customer ? await db.Customers.Where(c => c.Id == customer).Select(c => c.Phone).SingleOrDefaultAsync(ct)
            : riderId is { } rider ? await db.Riders.Where(r => r.Id == rider).Select(r => r.Phone).SingleOrDefaultAsync(ct)
            : null;
        return (email, string.IsNullOrEmpty(phone) ? null : phone);
    }

    /// <summary>A customer adds or changes the number their riders call.</summary>
    public async Task ChangePhoneAsync(int customerId, string phone, CancellationToken ct)
    {
        var customer = await db.Customers.SingleOrDefaultAsync(c => c.Id == customerId, ct)
            ?? throw new NotFoundException($"Customer {customerId} not found.");
        customer.ChangePhone(phone);
        await db.SaveChangesAsync(ct);
    }

    private async Task<Account> AccountAsync(AppUser user, CancellationToken ct)
    {
        var name = user.Role switch
        {
            Role.Customer => await db.Customers.Where(c => c.Id == user.CustomerId).Select(c => c.Name).SingleAsync(ct),
            Role.Rider => await db.Riders.Where(r => r.Id == user.RiderId).Select(r => r.Name).SingleAsync(ct),
            _ => Dispatcher,
        };
        return new Account(user.Id, user.Role, name, user.CustomerId, user.RiderId);
    }

    private static AppUser NewUser(string email, Role role, int? customerId = null, int? riderId = null) =>
        new()
        {
            UserName = email.Trim(),
            Email = email.Trim(),
            Role = role,
            CustomerId = customerId,
            RiderId = riderId,
        };

    /// <summary>Google may leave the name out; then it's the start of the email.</summary>
    private static string GoogleName(GoogleIdentity google)
    {
        var name = string.IsNullOrWhiteSpace(google.Name) ? google.Email.Split('@')[0] : google.Name.Trim();
        return name.Length > 100 ? name[..100] : name;
    }

    private static SignInException WrongCredentials() =>
        new("wrong_credentials", "That email and password don't match.");

    /// <summary>Identity's errors as the API's: taken emails, invalid emails, short passwords.</summary>
    private static void Check(IdentityResult result)
    {
        if (result.Succeeded)
        {
            return;
        }
        var error = result.Errors.First();
        throw error.Code switch
        {
            nameof(IdentityErrorDescriber.DuplicateEmail) or nameof(IdentityErrorDescriber.DuplicateUserName) =>
                new ConflictException("email_taken", "There's already an account with this email."),
            nameof(IdentityErrorDescriber.InvalidEmail) or nameof(IdentityErrorDescriber.InvalidUserName) =>
                new InvalidRequestException("invalid_email", "Enter an email address like name@example.com."),
            _ when error.Code.StartsWith("Password", StringComparison.Ordinal) =>
                new InvalidRequestException("weak_password", $"Use at least {MinPasswordLength} characters."),
            _ => new InvalidOperationException($"{error.Code}: {error.Description}"),
        };
    }
}
