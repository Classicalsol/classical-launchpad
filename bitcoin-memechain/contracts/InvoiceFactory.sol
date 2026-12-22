// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {MemeFactory} from "./MemeFactory.sol";
import {PaymentInvoice} from "./PaymentInvoice.sol";

/// @notice Issues registered, immutable payment addresses for the website backend.
/// @dev Creation consumes operator gas, so authentication/rate limits are also
///      needed on the public API. A unique orderId prevents replaying one order.
contract InvoiceFactory is Ownable2Step {
    uint256 public constant MAX_INVOICE_LIFETIME = 1 days;
    MemeFactory public immutable memeFactory;
    address public operator;
    mapping(bytes32 => address) public invoiceForOrder;
    mapping(address => bool) public isInvoice;

    event InvoiceCreated(bytes32 indexed orderId, address indexed invoice, address indexed recipient, uint256 quotedFee, uint64 expiresAt);
    event OperatorUpdated(address indexed oldOperator, address indexed newOperator);

    constructor(address initialOwner, address initialOperator, MemeFactory memeFactory_) Ownable(initialOwner) {
        require(initialOperator != address(0), "Zero operator");
        require(address(memeFactory_).code.length > 0, "Factory missing");
        memeFactory = memeFactory_;
        operator = initialOperator;
    }

    function setOperator(address next) external onlyOwner {
        require(next != address(0), "Zero operator");
        emit OperatorUpdated(operator, next);
        operator = next;
    }

    function createInvoice(
        bytes32 orderId,
        string calldata name_,
        string calldata symbol_,
        uint256 wholeSupply,
        address recipient,
        uint64 expiresAt
    ) external returns (address invoice) {
        require(msg.sender == operator, "Only operator");
        require(orderId != bytes32(0), "Empty order");
        require(invoiceForOrder[orderId] == address(0), "Order already issued");
        require(expiresAt > block.timestamp && expiresAt <= block.timestamp + MAX_INVOICE_LIFETIME, "Invalid expiry");
        PaymentInvoice created = new PaymentInvoice(memeFactory, orderId, name_, symbol_, wholeSupply, recipient, expiresAt);
        invoice = address(created);
        invoiceForOrder[orderId] = invoice;
        isInvoice[invoice] = true;
        emit InvoiceCreated(orderId, invoice, recipient, created.quotedFee(), expiresAt);
    }
}
