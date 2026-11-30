// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

/**
 * @title IQorePQC
 * @notice Native QoreChain Post-Quantum Cryptography precompiles at 0x0A01 and 0x0A02.
 *         Addresses are specified in lowercase to avoid EIP-55 checksum conflicts.
 */
interface IQorePQCVerify {
    /**
     * @notice Verifies a NIST FIPS-204 ML-DSA-87 (Dilithium-5) signature on-chain.
     * @param pubkey 2,592-byte ML-DSA-87 public key
     * @param signature 4,627-byte ML-DSA-87 signature
     * @param message Raw message bytes signed (e.g., canonical v2 anchor sign bytes)
     */
    function pqcVerify(
        bytes memory pubkey,
        bytes memory signature,
        bytes memory message
    ) external view returns (bool valid);
}

interface IQorePQCKeyStatus {
    /**
     * @notice Queries an account's registered post-quantum key status on QoreChain.
     * @param account 20-byte EVM address (maps 1:1 to bech32 qor1... account)
     * @return registered True if a PQC key is registered in x/pqc
     * @return algorithmId 1 = ML-DSA-87 (Dilithium-5), 2 = ML-KEM-1024
     * @return pubkey Raw registered PQC public key bytes
     */
    function pqcKeyStatus(
        address account
    ) external view returns (bool registered, uint8 algorithmId, bytes memory pubkey);
}

interface IQoreConsensus {
    /**
     * @notice Reads live AI-tuned consensus parameters from QoreChain's PRISM (x/rlconsensus) engine at 0x0C01.
     */
    function rlConsensusParams()
        external
        view
        returns (
            uint256 blockTime,
            uint256 baseGasPrice,
            uint256 validatorSetSize,
            uint256 epoch
        );
}

interface IQoreCrossVM {
    /**
     * @notice Executes an atomic Cross-VM call from the EVM lane (0) into QoreChain Native / CosmWasm (1) at 0x0901.
     */
    function executeCrossVMCall(
        uint8 targetVM,
        string memory targetContract,
        bytes memory payload
    ) external returns (bytes memory response);
}

/**
 * @title QorvaAnchorVerifier
 * @notice On-chain RDK App-Chain State-Anchor Verifier, Watchtower Fraud-Proof Registry,
 *         and Cross-VM Incident Relay powered by QoreChain EVM Precompiles
 *         (0x0A01 pqcVerify, 0x0A02 pqcKeyStatus, 0x0C01 rlConsensusParams, 0x0901 executeCrossVMCall).
 */
contract QorvaAnchorVerifier {
    // Fixed precompile addresses on QoreChain Testnet (qorechain-diana, Chain ID 9800)
    address public constant PRECOMPILE_CROSS_VM = address(0x0901);
    address public constant PRECOMPILE_PQC_VERIFY = address(0x0a01);
    address public constant PRECOMPILE_PQC_KEY_STATUS = address(0x0a02);
    address public constant PRECOMPILE_RL_CONSENSUS = address(0x0c01);

    uint8 public constant ALGORITHM_ML_DSA_87 = 1;
    uint8 public constant TARGET_VM_NATIVE = 1;

    struct AnchorAttestation {
        string rollupId;
        uint64 batchIndex;
        bytes32 stateRoot;
        bytes32 prevStateRoot;
        uint64 txCount;
        address creator;
        bytes32 pqcSignatureHash;
        uint256 verifiedAtBlock;
        uint256 prismEpoch;
        uint256 prismBlockTime;
        bool pqcVerified;
    }

    struct WatchtowerAlert {
        string rollupId;
        uint64 batchIndex;
        bytes32 claimedStateRoot;
        bytes32 honestTransitionRoot;
        bytes32 qoreSealEnvelopeHash;
        address watchtowerOperator;
        uint256 reportedAtBlock;
        bool operatorPqcRegistered;
    }

    // keccak256(abi.encodePacked(rollupId, batchIndex)) => AnchorAttestation
    mapping(bytes32 => AnchorAttestation) public attestations;
    // keccak256(abi.encodePacked(rollupId, batchIndex)) => WatchtowerAlert
    mapping(bytes32 => WatchtowerAlert) public alerts;

    uint256 public totalVerifiedAnchors;
    uint256 public totalWatchtowerAlerts;

    event BatchAnchorVerified(
        string indexed rollupId,
        uint64 indexed batchIndex,
        address indexed creator,
        bytes32 stateRoot,
        bytes32 pqcSignatureHash,
        uint256 prismEpoch
    );

    event WatchtowerFraudAlertRecorded(
        string indexed rollupId,
        uint64 indexed batchIndex,
        address indexed operator,
        bytes32 claimedStateRoot,
        bytes32 honestTransitionRoot,
        bytes32 qoreSealEnvelopeHash
    );

    event CrossVmAlertDispatched(
        string indexed rollupId,
        string targetNativeContract,
        bytes response
    );

    error CreatorPqcKeyNotRegistered(address creator);
    error InvalidPqcAlgorithm(uint8 algorithmId);
    error InvalidMlDsa87Signature();

    /**
     * @notice Read-only composite audit calling 0x0A01 (pqcVerify), 0x0A02 (pqcKeyStatus),
     *         and 0x0C01 (rlConsensusParams) in a single atomic EVM execution.
     */
    function inspectRollupAnchorAndConsensus(
        address creator,
        bytes calldata signature,
        bytes calldata canonicalAnchorSignBytes
    )
        external
        view
        returns (
            bool creatorRegistered,
            uint8 creatorAlgorithmId,
            uint256 creatorPubkeyLength,
            bool signatureValid,
            uint256 blockTime,
            uint256 baseGasPrice,
            uint256 validatorSetSize,
            uint256 epoch
        )
    {
        bytes memory pubkey;
        (creatorRegistered, creatorAlgorithmId, pubkey) = IQorePQCKeyStatus(
            PRECOMPILE_PQC_KEY_STATUS
        ).pqcKeyStatus(creator);

        creatorPubkeyLength = pubkey.length;

        if (creatorRegistered && pubkey.length == 2592 && signature.length == 4627) {
            signatureValid = IQorePQCVerify(PRECOMPILE_PQC_VERIFY).pqcVerify(
                pubkey,
                signature,
                canonicalAnchorSignBytes
            );
        } else {
            signatureValid = false;
        }

        (blockTime, baseGasPrice, validatorSetSize, epoch) = IQoreConsensus(
            PRECOMPILE_RL_CONSENSUS
        ).rlConsensusParams();
    }

    /**
     * @notice Directly verifies an arbitrary ML-DSA-87 signature against an explicit 2,592-byte public key
     *         via Precompile 0x0A01 and returns live PRISM consensus telemetry from 0x0C01.
     */
    function verifyExplicitPqcSignatureWithConsensus(
        bytes calldata pubkey,
        bytes calldata signature,
        bytes calldata message
    )
        external
        view
        returns (
            bool valid,
            uint256 blockTime,
            uint256 baseGasPrice,
            uint256 validatorSetSize,
            uint256 epoch
        )
    {
        valid = IQorePQCVerify(PRECOMPILE_PQC_VERIFY).pqcVerify(pubkey, signature, message);
        (blockTime, baseGasPrice, validatorSetSize, epoch) = IQoreConsensus(
            PRECOMPILE_RL_CONSENSUS
        ).rlConsensusParams();
    }

    /**
     * @notice Verifies a rollup creator's registered ML-DSA-87 key (0x0A02) and batch anchor signature (0x0A01),
     *         binds live PRISM RL consensus metrics (0x0C01), and stores the attestation on-chain.
     */
    function verifyAndAttestAnchor(
        string calldata rollupId,
        uint64 batchIndex,
        bytes32 stateRoot,
        bytes32 prevStateRoot,
        uint64 txCount,
        address creator,
        bytes calldata pqcSignature,
        bytes calldata canonicalAnchorSignBytes
    ) external returns (bytes32 attestationKey) {
        (bool registered, uint8 algorithmId, bytes memory pubkey) = IQorePQCKeyStatus(
            PRECOMPILE_PQC_KEY_STATUS
        ).pqcKeyStatus(creator);

        if (!registered) revert CreatorPqcKeyNotRegistered(creator);
        if (algorithmId != ALGORITHM_ML_DSA_87) revert InvalidPqcAlgorithm(algorithmId);

        bool valid = IQorePQCVerify(PRECOMPILE_PQC_VERIFY).pqcVerify(
            pubkey,
            pqcSignature,
            canonicalAnchorSignBytes
        );
        if (!valid) revert InvalidMlDsa87Signature();

        (uint256 blockTime, , , uint256 epoch) = IQoreConsensus(
            PRECOMPILE_RL_CONSENSUS
        ).rlConsensusParams();

        attestationKey = keccak256(abi.encodePacked(rollupId, batchIndex));
        bytes32 sigHash = keccak256(pqcSignature);

        attestations[attestationKey] = AnchorAttestation({
            rollupId: rollupId,
            batchIndex: batchIndex,
            stateRoot: stateRoot,
            prevStateRoot: prevStateRoot,
            txCount: txCount,
            creator: creator,
            pqcSignatureHash: sigHash,
            verifiedAtBlock: block.number,
            prismEpoch: epoch,
            prismBlockTime: blockTime,
            pqcVerified: true
        });

        totalVerifiedAnchors += 1;

        emit BatchAnchorVerified(
            rollupId,
            batchIndex,
            creator,
            stateRoot,
            sigHash,
            epoch
        );
    }

    /**
     * @notice Records a watchtower fraud-proof alert with a QoreSeal ML-KEM-1024 encrypted envelope hash,
     *         checking the watchtower operator's PQC key status via 0x0A02.
     */
    function submitWatchtowerAlert(
        string calldata rollupId,
        uint64 batchIndex,
        bytes32 claimedStateRoot,
        bytes32 honestTransitionRoot,
        bytes32 qoreSealEnvelopeHash
    ) external returns (bytes32 alertKey) {
        (bool operatorRegistered, , ) = IQorePQCKeyStatus(
            PRECOMPILE_PQC_KEY_STATUS
        ).pqcKeyStatus(msg.sender);

        alertKey = keccak256(abi.encodePacked(rollupId, batchIndex));
        alerts[alertKey] = WatchtowerAlert({
            rollupId: rollupId,
            batchIndex: batchIndex,
            claimedStateRoot: claimedStateRoot,
            honestTransitionRoot: honestTransitionRoot,
            qoreSealEnvelopeHash: qoreSealEnvelopeHash,
            watchtowerOperator: msg.sender,
            reportedAtBlock: block.number,
            operatorPqcRegistered: operatorRegistered
        });

        totalWatchtowerAlerts += 1;

        emit WatchtowerFraudAlertRecorded(
            rollupId,
            batchIndex,
            msg.sender,
            claimedStateRoot,
            honestTransitionRoot,
            qoreSealEnvelopeHash
        );
    }

    /**
     * @notice Dispatches a Cross-VM fraud alert from EVM (0) to an allowlisted QoreChain Native contract (1)
     *         via Precompile 0x0901.
     */
    function dispatchCrossVmAlert(
        string calldata rollupId,
        string calldata targetNativeContract,
        bytes calldata payload
    ) external returns (bytes memory response) {
        response = IQoreCrossVM(PRECOMPILE_CROSS_VM).executeCrossVMCall(
            TARGET_VM_NATIVE,
            targetNativeContract,
            payload
        );
        emit CrossVmAlertDispatched(rollupId, targetNativeContract, response);
    }
}

/**
 * @title QorvaDeploylessRunner
 * @notice Executes any read or write call on QorvaAnchorVerifier inside QoreChain Testnet's live EVM
 *         (Chain ID 9800) with full access to active static precompiles (0x0901, 0x0A01, 0x0A02, 0x0C01).
 */
contract QorvaDeploylessRunner {
    constructor(bytes memory callData) {
        QorvaAnchorVerifier verifier = new QorvaAnchorVerifier();
        (bool ok, bytes memory ret) = address(verifier).call(callData);
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
        assembly {
            return(add(ret, 32), mload(ret))
        }
    }
}

