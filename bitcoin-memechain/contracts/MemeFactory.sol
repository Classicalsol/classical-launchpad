// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {MemeToken} from "./MemeToken.sol";

/// @notice Permissionless direct launches, plus token creation to a supplied recipient.
/// @dev PaymentInvoice calls createTokenFor atomically with its exact native payment.
///      Token indexes start at zero; consumers should bound reads by tokenCount.
contract MemeFactory is Ownable2Step, ReentrancyGuard {
    address payable public treasury;
    uint256 public creationFee;
    uint256 public tokenCount;
    mapping(uint256 => address) public tokenAt;
    event TokenCreated(address indexed token, address indexed payer, address indexed recipient, string name, string symbol, uint256 supply);
    event TreasuryUpdated(address indexed oldTreasury, address indexed newTreasury);
    event CreationFeeUpdated(uint256 oldFee, uint256 newFee);
    constructor(address initialOwner, address payable initialTreasury, uint256 initialFee) Ownable(initialOwner) {
        require(initialTreasury != address(0), "Zero treasury");
        require(initialFee <= 10 ether, "Fee too high");
        treasury = initialTreasury;
        creationFee = initialFee;
    }
    function createToken(string calldata name_, string calldata symbol_, uint256 wholeSupply)
        external payable nonReentrant returns (address) {
        return _create(name_, symbol_, wholeSupply, msg.sender);
    }
    function createTokenFor(string calldata name_, string calldata symbol_, uint256 wholeSupply, address recipient)
        external payable nonReentrant returns (address) {
        return _create(name_, symbol_, wholeSupply, recipient);
    }
    function _create(string calldata name_, string calldata symbol_, uint256 wholeSupply, address recipient)
        private returns (address) {
        require(msg.value == creationFee, "Incorrect fee");
        require(recipient != address(0), "Zero recipient");
        MemeToken token = new MemeToken(name_, symbol_, wholeSupply, recipient);
        tokenAt[tokenCount] = address(token);
        tokenCount++;
        (bool ok,) = treasury.call{value: msg.value}("");
        require(ok, "Treasury payment failed");
        emit TokenCreated(address(token), msg.sender, recipient, name_, symbol_, wholeSupply);
        return address(token);
    }
    function setTreasury(address payable next) external onlyOwner {
        require(next != address(0), "Zero treasury");
        emit TreasuryUpdated(treasury, next);
        treasury = next;
    }
    function setCreationFee(uint256 next) external onlyOwner {
        require(next <= 10 ether, "Fee too high");
        emit CreationFeeUpdated(creationFee, next);
        creationFee = next;
    }
}

