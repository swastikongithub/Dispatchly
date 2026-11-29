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
}
