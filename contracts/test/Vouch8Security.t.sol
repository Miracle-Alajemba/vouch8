// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "../src/Vouch8ERC8004Registry.sol";
import "../src/Vouch8Vault.sol";
import "../src/Vouch8Escrow.sol";

contract MockTUSD8Security is ERC20 {
    constructor() ERC20("Test USD8", "tUSD8") {}
    function decimals() public pure override returns (uint8) { return 6; }
    function mint(address to, uint256 amount) external { _mint(to, amount); }
}

contract Vouch8SecurityTest is Test {
    MockTUSD8Security tusd8;
    Vouch8ERC8004Registry registry;
    Vouch8Escrow escrow;
    Vouch8Vault vault;

    address user = address(0x1111);
    address orchestratorKey = address(0x2222);
    address workerA = address(0x3333);
    address workerB = address(0x4444);
    address attacker = address(0x5555);
    address unregisteredWorker = address(0x6666);

    uint256 constant INITIAL_DEPOSIT = 10_000_000; // 10 tUSD8
    uint256 constant MAX_PER_TASK = 1_000_000; // 1.00 tUSD8
    uint256 constant DAILY_LIMIT = 3_000_000; // 3.00 tUSD8

    function setUp() public {
        tusd8 = new MockTUSD8Security();
        registry = new Vouch8ERC8004Registry();
        escrow = new Vouch8Escrow(address(tusd8), address(registry));
        vault = new Vouch8Vault(address(tusd8), address(escrow));

        registry.setEscrowContract(address(escrow));
        escrow.setVault(address(vault));

        tusd8.mint(user, INITIAL_DEPOSIT);
        vm.startPrank(user);
        tusd8.approve(address(vault), INITIAL_DEPOSIT);
        vault.deposit(INITIAL_DEPOSIT);
        vault.grantSession(orchestratorKey, MAX_PER_TASK, DAILY_LIMIT, 1 days);
        vm.stopPrank();

        vm.prank(workerA);
        registry.registerAgent("worker-alpha", "ipfs://alpha", workerA);

        vm.prank(workerB);
        registry.registerAgent("worker-beta", "ipfs://beta", workerB);
    }

    // -------------------------------------------------------------------------
    // Escrow lifecycle & authorization
    // -------------------------------------------------------------------------

    function testAwardBidRevertsForUnauthorizedCaller() public {
        vm.prank(orchestratorKey);
        uint256 taskId = escrow.postTask(keccak256("task"), 500_000, 60, 100);

        vm.prank(workerA);
        escrow.submitBid(taskId, 400_000);

        vm.prank(attacker);
        vm.expectRevert("Not authorized");
        escrow.awardBid(taskId, workerA);
    }

    function testDoubleAwardAndBidAfterAwardRevert() public {
        vm.prank(orchestratorKey);
        uint256 taskId = escrow.postTask(keccak256("task"), 500_000, 60, 100);

        vm.prank(workerA);
        escrow.submitBid(taskId, 400_000);

        vm.prank(orchestratorKey);
        escrow.awardBid(taskId, workerA);

        vm.prank(orchestratorKey);
        vm.expectRevert("Task not open");
        escrow.awardBid(taskId, workerA);

        vm.prank(workerB);
        vm.expectRevert("Task not open");
        escrow.submitBid(taskId, 300_000);
    }

    function testSettleTaskRevertsForNonWinnerAndAfterDeadline() public {
        vm.prank(orchestratorKey);
        uint256 taskId = escrow.postTask(keccak256("task"), 500_000, 60, 100);

        vm.prank(workerA);
        escrow.submitBid(taskId, 400_000);

        vm.prank(orchestratorKey);
        escrow.awardBid(taskId, workerA);

        // Non-winner cannot settle
        vm.prank(workerB);
        vm.expectRevert("Only winning worker");
        escrow.settleTask(taskId, keccak256("forged-output"));

        // Warp strictly past deadline (block.timestamp > deadline)
        vm.warp(block.timestamp + 61);
        vm.prank(workerA);
        vm.expectRevert("SLA deadline missed");
        escrow.settleTask(taskId, keccak256("late-output"));
    }

    function testClaimTimeoutRefundTimingAndNoDoubleRefund() public {
        vm.prank(orchestratorKey);
        uint256 taskId = escrow.postTask(keccak256("task"), 500_000, 60, 100);

        vm.prank(workerA);
        escrow.submitBid(taskId, 400_000);

        vm.prank(orchestratorKey);
        escrow.awardBid(taskId, workerA);
        assertEq(vault.balances(user), INITIAL_DEPOSIT - 400_000);

        // Before and exactly at deadline must revert
        vm.expectRevert("SLA deadline not passed");
        escrow.claimTimeoutRefund(taskId);

        vm.warp(block.timestamp + 60);
        vm.expectRevert("SLA deadline not passed");
        escrow.claimTimeoutRefund(taskId);

        // 1 second past deadline succeeds and credits exact lockedAmount once
        vm.warp(block.timestamp + 1);
        escrow.claimTimeoutRefund(taskId);
        assertEq(vault.balances(user), INITIAL_DEPOSIT);
        assertEq(tusd8.balanceOf(address(escrow)), 0);

        // Second refund claim reverts (no double refund)
        vm.expectRevert("Task not awarded");
        escrow.claimTimeoutRefund(taskId);
    }

    // -------------------------------------------------------------------------
    // Worker gating (minReputation & registration)
    // -------------------------------------------------------------------------

    function testMinReputationAndRegistrationGating() public {
        // High reputation task (> 100 baseline) rejects freshly registered worker
        vm.prank(orchestratorKey);
        uint256 highRepTaskId = escrow.postTask(keccak256("high-rep"), 500_000, 60, 115);

        vm.prank(workerA);
        vm.expectRevert("Failed ERC-8004 check");
        escrow.submitBid(highRepTaskId, 400_000);

        // Unregistered worker is rejected even when minReputation == 0
        vm.prank(orchestratorKey);
        uint256 openTaskId = escrow.postTask(keccak256("any-rep"), 500_000, 60, 0);

        vm.prank(unregisteredWorker);
        vm.expectRevert("Failed ERC-8004 check");
        escrow.submitBid(openTaskId, 400_000);
    }

    // -------------------------------------------------------------------------
    // Session boundaries, expiry, revocation & 24h rolling window
    // -------------------------------------------------------------------------

    function testExpiredSessionBehaviorOnPostAndAward() public {
        // NOTE: Current Vouch8Escrow.postTask checks only `owner != 0 && !revoked`,
        // not `expiresAt`; expiry is enforced in Vouch8Vault.spendForEscrow on awardBid.
        vm.warp(block.timestamp + 1 days + 1);

        vm.prank(orchestratorKey);
        uint256 taskId = escrow.postTask(keccak256("posted-after-expiry"), 500_000, 60, 100);

        vm.prank(workerA);
        escrow.submitBid(taskId, 400_000);

        vm.prank(orchestratorKey);
        vm.expectRevert("Session expired");
        escrow.awardBid(taskId, workerA);
    }

    function testRevokedSessionBlocksPostTaskAndAwardBid() public {
        vm.prank(orchestratorKey);
        uint256 preExistingTaskId = escrow.postTask(keccak256("open-before-revoke"), 500_000, 60, 100);
        vm.prank(workerA);
        escrow.submitBid(preExistingTaskId, 400_000);

        vm.prank(user);
        vault.revokeSession(orchestratorKey);

        // Existing open task cannot be awarded once session is revoked
        vm.prank(orchestratorKey);
        vm.expectRevert("Session revoked");
        escrow.awardBid(preExistingTaskId, workerA);

        // New postTask calls also revert while session is revoked
        vm.prank(orchestratorKey);
        vm.expectRevert("Unauthorized orchestrator session");
        escrow.postTask(keccak256("blocked-post"), 500_000, 60, 100);
    }

    function testPerTaskCapBoundaryExactPassAndPlusOneWeiReverts() public {
        vm.prank(orchestratorKey);
        uint256 taskId = escrow.postTask(keccak256("cap-boundary"), 2_000_000, 60, 100);

        // +1 wei over maxPerTask must revert
        vm.prank(workerA);
        escrow.submitBid(taskId, MAX_PER_TASK + 1);

        vm.prank(orchestratorKey);
        vm.expectRevert("Exceeds per-task cap");
        escrow.awardBid(taskId, workerA);

        // Exactly at maxPerTask must succeed
        vm.prank(workerA);
        escrow.submitBid(taskId, MAX_PER_TASK);

        vm.prank(orchestratorKey);
        escrow.awardBid(taskId, workerA);
        assertEq(vault.balances(user), INITIAL_DEPOSIT - MAX_PER_TASK);
    }

    function testDailyLimitBoundaryAndResetAfterOneDay() public {
        // Grant a 2-day session so we can warp +1 day without expiring the session
        address longKey = address(0x7777);
        vm.prank(user);
        vault.grantSession(longKey, MAX_PER_TASK, DAILY_LIMIT, 2 days);

        // Spend 3 x 1_000_000 = 3_000_000 (exact DAILY_LIMIT)
        for (uint256 i = 0; i < 3; i++) {
            vm.prank(longKey);
            uint256 id = escrow.postTask(keccak256(abi.encode("day0", i)), MAX_PER_TASK, 60, 100);
            vm.prank(workerA);
            escrow.submitBid(id, MAX_PER_TASK);
            vm.prank(longKey);
            escrow.awardBid(id, workerA);
        }

        // Next 1 wei on same 24h window reverts
        vm.prank(longKey);
        uint256 overId = escrow.postTask(keccak256("over-daily"), 1, 60, 100);
        vm.prank(workerA);
        escrow.submitBid(overId, 1);

        vm.prank(longKey);
        vm.expectRevert("Exceeds 24h daily limit");
        escrow.awardBid(overId, workerA);

        // After 1 day passes, daily window resets and full spend succeeds
        vm.warp(block.timestamp + 1 days);
        vm.prank(longKey);
        uint256 day1Id = escrow.postTask(keccak256("day1"), MAX_PER_TASK, 60, 100);
        vm.prank(workerA);
        escrow.submitBid(day1Id, MAX_PER_TASK);
        vm.prank(longKey);
        escrow.awardBid(day1Id, workerA);

        assertEq(vault.balances(user), INITIAL_DEPOSIT - (4 * MAX_PER_TASK));
    }

    // -------------------------------------------------------------------------
    // Vault custody & access control
    // -------------------------------------------------------------------------

    function testVaultWithdrawLimitAndEscrowOnlyGuards() public {
        vm.prank(user);
        vm.expectRevert("Insufficient vault balance");
        vault.withdraw(INITIAL_DEPOSIT + 1);

        vm.prank(attacker);
        vm.expectRevert("Only Vouch8Escrow");
        vault.spendForEscrow(orchestratorKey, 100);

        vm.prank(attacker);
        vm.expectRevert("Only Vouch8Escrow");
        vault.creditRefund(user, 100);
    }

    // -------------------------------------------------------------------------
    // Registry reputation math (+15 / -30, floor 0, ceiling 1000) & access guard
    // -------------------------------------------------------------------------

    function testRegistryReputationMathFloorCeilingAndAccessControl() public {
        vm.prank(attacker);
        vm.expectRevert("Only Vouch8Escrow");
        registry.recordSLAOutcome(workerA, 1, true);

        // Slash below 30 clamps to 0 (starts at 100: 100 -> 70 -> 40 -> 10 -> 0)
        vm.startPrank(address(escrow));
        registry.recordSLAOutcome(workerA, 1, false);
        registry.recordSLAOutcome(workerA, 2, false);
        registry.recordSLAOutcome(workerA, 3, false);
        (,,,,, uint256 beforeFloor,) = registry.profiles(workerA);
        assertEq(beforeFloor, 10);

        registry.recordSLAOutcome(workerA, 4, false);
        (,,, uint256 completedA, uint256 missedA, uint256 atFloor,) = registry.profiles(workerA);
        assertEq(completedA, 0);
        assertEq(missedA, 4);
        assertEq(atFloor, 0);

        // Repeated +15 increases reach and clamp at 1000 ceiling (starts at 100; 60 x 15 = 900)
        for (uint256 i = 0; i < 61; i++) {
            registry.recordSLAOutcome(workerB, i + 1, true);
        }
        (,,, uint256 completedB,, uint256 atCeiling,) = registry.profiles(workerB);
        assertEq(completedB, 61);
        assertEq(atCeiling, 1000);
        vm.stopPrank();
    }
}
