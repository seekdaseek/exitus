/**
 * exitus gate: does the allowance program work for SPL Token AND Token-2022 mints, at 6 and 9 decimals?
 * One capped period, pull in two slices, a pull over the period cap refused, the allowance reaches 0,
 * revoke ends delegate none. Skipped unless LOCALNET_RPC points at a loopback validator that cloned the program.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TOKEN_PROGRAM_ADDRESS } from '@solana-program/token'
import {
  extension,
  getMintSize as getMintSize2022,
  getPostInitializeInstructionsForMintExtensions,
  getPreInitializeInstructionsForMintExtensions,
  TOKEN_2022_PROGRAM_ADDRESS,
} from '@solana-program/token-2022'
import { getCreateAccountInstruction } from '@solana-program/system'
import { findAssociatedTokenPda, getCreateAssociatedTokenInstructionAsync, getInitializeMintInstruction, getMintToInstruction } from '@solana-program/token'
import { generateKeyPairSigner, type Address, type KeyPairSigner } from '@solana/kit'
import { signAndSend, type Rpc } from './tx.js'
import { buildGrantTx, buildRevokeTx, pullInstruction, readAta } from './mandate-chain.js'
import {
  assertOk,
  ataFor,
  deviceSignAndSend,
  funded,
  mintTo,
  requireLocal,
  signAndLand,
  skipLocalnet,
  sleep,
  tokenBalance,
} from './test/localnet.js'

/** A Token-2022 mint shaped like the pump.fun ones we saw on mainnet (QBTC, QI): metadataPointer + tokenMetadata. */
async function pumpShapedMint(rpc: Rpc, payer: KeyPairSigner, owner: Address, amount: bigint, decimals: number) {
  const mint = await generateKeyPairSigner()
  const exts = [
    extension('MetadataPointer', { authority: payer.address, metadataAddress: mint.address }),
    extension('TokenMetadata', {
      updateAuthority: payer.address,
      mint: mint.address,
      name: 'Exit Test',
      symbol: 'EXT',
      uri: 'https://example.invalid/x.json',
      additionalMetadata: new Map(),
    }),
  ]
  const space = BigInt(getMintSize2022([exts[0]!]))
  const rent = await rpc.getMinimumBalanceForRentExemption(BigInt(getMintSize2022(exts))).send()
  const [ata] = await findAssociatedTokenPda({ mint: mint.address, owner, tokenProgram: TOKEN_2022_PROGRAM_ADDRESS })
  assertOk(
    await signAndSend(rpc, payer, [
      getCreateAccountInstruction({ payer, newAccount: mint, lamports: rent, space, programAddress: TOKEN_2022_PROGRAM_ADDRESS }),
      ...getPreInitializeInstructionsForMintExtensions(mint.address, exts),
      getInitializeMintInstruction({ mint: mint.address, decimals, mintAuthority: payer.address }, { programAddress: TOKEN_2022_PROGRAM_ADDRESS }),
      ...getPostInitializeInstructionsForMintExtensions(mint.address, payer, exts),
      await getCreateAssociatedTokenInstructionAsync({ payer, mint: mint.address, owner, tokenProgram: TOKEN_2022_PROGRAM_ADDRESS }),
      getMintToInstruction({ mint: mint.address, token: ata, mintAuthority: payer, amount }, { programAddress: TOKEN_2022_PROGRAM_ADDRESS }),
    ]),
  )
  return { mint: mint.address, ata }
}

const kinds: Array<{ label: string; program: Address; decimals: number; pump?: boolean }> = [
  { label: 'SPL Token 6 decimals', program: TOKEN_PROGRAM_ADDRESS, decimals: 6 },
  { label: 'SPL Token 9 decimals', program: TOKEN_PROGRAM_ADDRESS, decimals: 9 },
  { label: 'Token-2022 6 decimals', program: TOKEN_2022_PROGRAM_ADDRESS, decimals: 6 },
  { label: 'Token-2022 9 decimals', program: TOKEN_2022_PROGRAM_ADDRESS, decimals: 9 },
  { label: 'Token-2022 6 decimals with metadataPointer + tokenMetadata (pump.fun shape)', program: TOKEN_2022_PROGRAM_ADDRESS, decimals: 6, pump: true },
]

test('exitus: capped hourly delegation on SPL and Token-2022 mints', { skip: skipLocalnet, timeout: 240_000 }, async (t) => {
  const rpc = requireLocal()
  const exec = await funded(rpc)
  const sink = await funded(rpc)
  for (const k of kinds) {
    await t.test(k.label, async () => {
      const owner = await funded(rpc)
      const unit = 10n ** BigInt(k.decimals)
      const { mint, ata } = k.pump
        ? await pumpShapedMint(rpc, owner, owner.address, 1_000n * unit, k.decimals)
        : await mintTo(rpc, owner, owner.address, 1_000n * unit, k.decimals, k.program)
      const sinkAta = await ataFor(rpc, sink, mint, exec.address, k.program)
      const slot = await rpc.getSlot({ commitment: 'confirmed' }).send()
      const now = BigInt((await rpc.getBlockTime(slot).send()) ?? 0n)
      const cap = 100n * unit
      // one hourly period that expires in 300 s: lifetime total = exactly one period
      const g = await buildGrantTx(rpc, {
        owner: owner.address,
        mint,
        delegatee: exec.address,
        nonce: 1n,
        amountPerPeriod: cap,
        periodLengthS: 3600n,
        startTs: 0n,
        expiryTs: now + 300n,
        tokenProgram: k.program,
      })
      assertOk(await deviceSignAndSend(rpc, owner, g.transactionBase64))
      assert.equal(g.allowance, cap)
      let a = await readAta(rpc, ata)
      assert.equal(a.delegate, g.authorityPda)
      assert.equal(a.delegatedAmount, cap.toString(), 'token-level cap, not u64::MAX')
      const pull = (amount: bigint) =>
        pullInstruction({
          delegatee: exec,
          delegationPda: g.delegationPda,
          delegator: owner.address,
          delegatorAta: ata,
          receiverAta: sinkAta,
          mint,
          amount,
          tokenProgram: k.program,
        }).then((ix) => signAndLand(rpc, exec, [ix]))
      assertOk(await pull(60n * unit))
      assert.equal(await tokenBalance(rpc, sinkAta), 60n * unit)
      const over = await pull(60n * unit) // 120 > 100 cap
      assert.notEqual(over.err, null, 'over the period cap is refused')
      assert.equal(await tokenBalance(rpc, sinkAta), 60n * unit)
      assertOk(await pull(40n * unit))
      assert.equal(await tokenBalance(rpc, sinkAta), cap)
      a = await readAta(rpc, ata)
      assert.equal(a.delegate, null, 'allowance spent: delegate cleared')
      const r = await buildRevokeTx(rpc, owner.address, g.delegationPda, mint, k.program)
      assertOk(await deviceSignAndSend(rpc, owner, r.transactionBase64))
      assert.equal((await readAta(rpc, ata)).delegate, null)
      await sleep(10)
      console.log(`RESULT ${k.label}: grant ok, allowance ${g.allowance}, pulls 60+40 ok, over-cap refused (${over.err}), delegate none, revoke ok`)
    })
  }
})
