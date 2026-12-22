// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {MemeToken} from "./MemeToken.sol";

/// @notice Permissionless creator factory. Launch fees go to the treasury.
contract MemeFactory is Ownable2Step, ReentrancyGuard {
    address payable public treasury;
    uint256 public creationFee;
    uint256 public tokenCount;
    event TokenCreated(address indexed token, address indexed creator, string name, string symbol, uint256 supply);
    event TreasuryUpdated(address indexed oldTreasury, address indexed newTreasury);
    event CreationFeeUpdated(uint256 oldFee, uint256 newFee);

    constructor(address initialOwner, address payable initialTreasury, uint256 initialFee)
        Ownable(initialOwner)
    {
        require(initialTreasury != address(0), "Zero treasury");
        require(initialFee <= 10 ether, "Fee too high");
        treasury = initialTreasury;
        creationFee = initialFee;
    }
    function createToken(string calldata name_, string calldata symbol_, uint256 wholeSupply)
        external payable nonReentrant returns (address)
    {
        require(msg.value == creationFee, "Incorrect fee");
        MemeToken token = new MemeToken(name_, symbol_, wholeSupply, msg.sender);
        tokenCount += 1;
        (bool ok,) = treasury.call{value: msg.value}("");
        require(ok, "Treasury payment failed");
        emit TokenCreated(address(token), msg.sender, name_, symbol_, wholeSupply);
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
