namespace Dispatchly.Domain.Customers;

/// <summary>An Indian mobile number, kept as "+91 98100 12345" (the seed's form, PLAN.md §12).</summary>
public static class PhoneNumber
{
    /// <summary>
    /// What a person typed, in the kept form: ten digits, with or without +91, with spaces,
    /// dashes and brackets anywhere. Null when it isn't a number like that.
    /// </summary>
    public static string? Normalize(string? input)
    {
        if (input is null)
        {
            return null;
        }
        var number = string.Concat(input.Where(c => !char.IsWhiteSpace(c) && c is not ('-' or '(' or ')')));
        if (number.StartsWith("+91", StringComparison.Ordinal))
        {
            number = number[3..];
        }
        return number.Length == 10 && number.All(char.IsAsciiDigit) ? $"+91 {number[..5]} {number[5..]}" : null;
    }
}
