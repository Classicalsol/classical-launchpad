// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Fixed-supply token. No owner minting, pausing, or freeze authority.
contract MemeToken is ERC20 {
    constructor(string memory name_, string memory symbol_, uint256 wholeSupply, address recipient)
        ERC20(name_, symbol_)
    {
        require(bytes(name_).length > 0 && bytes(name_).length <= 64, "Invalid name");
        require(bytes(symbol_).length > 0 && bytes(symbol_).length <= 16, "Invalid ticker");
        require(recipient != address(0), "Zero recipient");
        require(wholeSupply > 0 && wholeSupply <= 1_000_000_000_000_000, "Supply out of range");
        _mint(recipient, wholeSupply * 10 ** decimals());
    }
}
