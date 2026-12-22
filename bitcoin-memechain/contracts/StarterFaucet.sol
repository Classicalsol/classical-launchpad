// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @notice Operator-funded native currency starter grants; 1000 native coins per address.
/// @dev Offchain identity and sybil protection are essential. One grant/address alone
///      does NOT prove that a wallet is new, or stop one user creating many addresses.
contract StarterFaucet is Ownable2Step, ReentrancyGuard {
    uint256 public constant STARTER_GRANT = 1000 ether;
    mapping(address => bool) public claimed;
    event StarterGranted(address indexed recipient, uint256 amount);
    event TreasuryWithdrawal(address indexed recipient, uint256 amount);

    constructor(address initialOwner) Ownable(initialOwner) {}
    receive() external payable {}

    function grant(address payable recipient) external onlyOwner nonReentrant {
        require(recipient != address(0), "Invalid wallet");
        require(!claimed[recipient], "Already granted");
        require(address(this).balance >= STARTER_GRANT, "Insufficient treasury");
        claimed[recipient] = true;
        (bool success,) = recipient.call{value: STARTER_GRANT}("");
        require(success, "Transfer failed");
        emit StarterGranted(recipient, STARTER_GRANT);
    }

    function withdraw(address payable to, uint256 amount) external onlyOwner nonReentrant {
        require(to != address(0), "Invalid recipient");
        (bool success,) = to.call{value:amount}("");
        require(success, "Withdrawal failed");
        emit TreasuryWithdrawal(to, amount);
    }
}

