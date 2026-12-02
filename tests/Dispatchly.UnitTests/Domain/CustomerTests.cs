using Dispatchly.Domain;
using Dispatchly.Domain.Customers;
using Dispatchly.Domain.Orders;

namespace Dispatchly.UnitTests.Domain;

public sealed class CustomerTests
{
    [Theory]
    [InlineData("9810012345")]
    [InlineData("98100 12345")]
    [InlineData("+91 98100 12345")]
    [InlineData("+919810012345")]
    [InlineData(" (+91) 98100-12345 ")]
    public void A_mobile_number_is_kept_in_one_form(string typed) =>
        Assert.Equal("+91 98100 12345", PhoneNumber.Normalize(typed));

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("981001234")]
    [InlineData("98100123456")]
    [InlineData("+44 98100 12345")]
    [InlineData("98100 1234x")]
    [InlineData("٩٨١٠٠١٢٣٤٥")]
    public void Anything_else_is_not_a_mobile_number(string? typed) =>
        Assert.Null(PhoneNumber.Normalize(typed));

    [Fact]
    public void A_customer_without_a_phone_can_add_one()
    {
        var customer = new Customer("Rahul Mehta", "", []);
        Assert.False(customer.HasPhone);

        customer.ChangePhone("98100 12345");

        Assert.True(customer.HasPhone);
        Assert.Equal("+91 98100 12345", customer.Phone);
        Assert.Equal("invalid_phone", Assert.Throws<DomainException>(() => customer.ChangePhone("12345")).Code);
        Assert.Equal("+91 98100 12345", customer.Phone);
    }

    [Fact]
    public void A_customer_without_a_phone_cannot_order()
    {
        var restaurant = Build.Restaurant();

        var error = Assert.Throws<DomainException>(() => Order.Place(
            1,
            restaurant,
            new Customer("Rahul Mehta", "", []),
            [OrderItem.From(restaurant.Menu[0], 1)],
            new OrderDrop(Build.LajpatNagar, "B-14", "Lajpat Nagar II", null),
            PaymentMethod.Cash,
            "1234",
            Build.Policy,
            Build.Now));

        Assert.Equal("phone_required", error.Code);
    }

    [Fact]
    public void An_address_saved_under_a_name_it_has_replaces_that_one_where_it_is()
    {
        var customer = new Customer("Kabir Rao", "+91 98100 12345",
        [
            new SavedAddress { Label = "Home", Address = "C-9, Nizamuddin East", Area = "Nizamuddin East", Lat = 28.5893, Lng = 77.2510 },
            new SavedAddress { Label = "Work", Address = "F-41, Inner Circle", Area = "Connaught Place", Lat = 28.6328, Lng = 77.2197 },
        ]);

        customer.SaveAddress(" home ", "B-14, Lajpat Nagar II", "Lajpat Nagar II", 28.5672, 77.2372);
        customer.SaveAddress("Mom's place", "22, Sundar Nagar", "Sundar Nagar", 28.6020, 77.2420);

        Assert.Equal(
            [
                ("home", "B-14, Lajpat Nagar II", "Lajpat Nagar II", 28.5672, 77.2372),
                ("Work", "F-41, Inner Circle", "Connaught Place", 28.6328, 77.2197),
                ("Mom's place", "22, Sundar Nagar", "Sundar Nagar", 28.6020, 77.2420),
            ],
            customer.SavedAddresses.Select(a => (a.Label, a.Address, a.Area, a.Lat, a.Lng)));
    }

    [Fact]
    public void An_address_needs_a_name_and_there_is_room_for_ten()
    {
        var customer = new Customer("Kabir Rao", "+91 98100 12345", []);

        Assert.Equal("invalid_label", Assert.Throws<DomainException>(() => customer.SaveAddress("  ", "C-9", "Nizamuddin East", 28.5893, 77.2510)).Code);
        Assert.Equal("invalid_label", Assert.Throws<DomainException>(() => customer.SaveAddress(new string('a', 41), "C-9", "Nizamuddin East", 28.5893, 77.2510)).Code);
        for (var i = 1; i <= Customer.MaxAddresses; i++)
        {
            customer.SaveAddress($"Place {i}", "C-9", "Nizamuddin East", 28.5893, 77.2510);
        }
        Assert.Equal("too_many_addresses", Assert.Throws<DomainException>(() => customer.SaveAddress("One more", "C-9", "Nizamuddin East", 28.5893, 77.2510)).Code);
        // Replacing one still works when the list is full.
        customer.SaveAddress("place 3", "D-2", "Nizamuddin East", 28.5893, 77.2510);
        Assert.Equal(Customer.MaxAddresses, customer.SavedAddresses.Count);
    }

    [Fact]
    public void An_address_is_deleted_by_its_name()
    {
        var customer = new Customer("Kabir Rao", "+91 98100 12345",
        [
            new SavedAddress { Label = "Home", Address = "C-9, Nizamuddin East", Area = "Nizamuddin East", Lat = 28.5893, Lng = 77.2510 },
            new SavedAddress { Label = "Work", Address = "F-41, Inner Circle", Area = "Connaught Place", Lat = 28.6328, Lng = 77.2197 },
        ]);

        Assert.True(customer.RemoveAddress("HOME"));
        Assert.False(customer.RemoveAddress("Home"));

        Assert.Equal(["Work"], customer.SavedAddresses.Select(a => a.Label));
    }
}
