// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {MemeFactory} from "./MemeFactory.sol";

/// @notice A single-use payment address bound to one token and one recipient.
/// @dev A normal, gas-estimated native coin transfer invokes receive() and launches
///      atomically. A fixed 21,000-gas transfer cannot execute this contract.
///      Failure reverts the payment and mint together; the sender still pays gas.
contract PaymentInvoice is ReentrancyGuard {
    MemeFactory public immutable factory;
    address public immutable issuer;
    bytes32 public immutable orderId;
    address public immutable recipient;
    address public immutable quotedTreasury;
    uint256 public immutable quotedFee;
    uint256 public immutable wholeSupply;
    uint64 public immutable expiresAt;
    string public tokenName;
    string public tokenSymbol;
    bool public paid;
    address public token;
    uint256 public paidBlock;

    event InvoicePaid(bytes32 indexed orderId, address indexed payer, address indexed token, uint256 amount);

    constructor(
        MemeFactory factory_,
        bytes32 orderId_,
        string memory name_,
        string memory symbol_,
        uint256 wholeSupply_,
        address recipient_,
        uint64 expiresAt_
    ) {
        require(address(factory_).code.length > 0, "Factory missing");
        require(orderId_ != bytes32(0), "Empty order");
        require(recipient_ != address(0), "Zero recipient");
        require(expiresAt_ > block.timestamp, "Invalid expiry");
        require(bytes(name_).length > 0 && bytes(name_).length <= 64, "Invalid name");
        require(bytes(symbol_).length > 0 && bytes(symbol_).length <= 16, "Invalid ticker");
        require(wholeSupply_ > 0 && wholeSupply_ <= 1_000_000_000_000_000, "Supply out of range");
        factory = factory_;
        issuer = msg.sender;
        orderId = orderId_;
        tokenName = name_;
        tokenSymbol = symbol_;
        wholeSupply = wholeSupply_;
        recipient = recipient_;
        expiresAt = expiresAt_;
        quotedFee = factory_.creationFee();
        quotedTreasury = factory_.treasury();
    }

    receive() external payable nonReentrant {
        _pay();
    }

    /// @notice Equivalent to a native transfer; usable by contract-wallet tooling.
    function pay() external payable nonReentrant {
        _pay();
    }

    function _pay() private {
        require(!paid, "Invoice already paid");
        require(block.timestamp <= expiresAt, "Invoice expired");
        require(msg.value == quotedFee, "Incorrect invoice amount");
        require(factory.creationFee() == quotedFee, "Fee changed; create new invoice");
        require(factory.treasury() == quotedTreasury, "Treasury changed; create new invoice");

        paid = true;
        paidBlock = block.number;
        token = factory.createTokenFor{value: quotedFee}(tokenName, tokenSymbol, wholeSupply, recipient);
        emit InvoicePaid(orderId, msg.sender, token, msg.value);
    }
}
