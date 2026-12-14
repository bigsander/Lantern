//! End-to-end tests of the compiled program in LiteSVM.
//!
//! LiteSVM 0.6 runs the Solana 2.2 runtime, which can't load the final SBPF v3 format that devnet
//! and mainnet require for new deploys (SIMD-0500). So these tests run an SBPF v0 build of the
//! same source, from the same compiler; the deployed v3 binary is exercised by
//! scripts/devnet-smoke.ts. Build both, then test:
//!   cargo build-sbf --arch v3 --manifest-path programs/lantern/Cargo.toml --sbf-out-dir target/deploy
//!   cargo build-sbf --arch v0 --manifest-path programs/lantern/Cargo.toml --sbf-out-dir target/deploy-v0
//!   cargo test -p lantern --test lifecycle -- --nocapture
//! Those are the mainnet build (the default). To test the devnet build, add `--features devnet` to
//! the v0 build and to `cargo test`: the binary and the tests must be built for the same network.
//!
//! The program is deployed as an upgradeable program with a real upgrade authority, USDC is a
//! real SPL mint, and every check below reads on-chain account state after real transactions.

use anchor_lang::prelude::Pubkey;
use anchor_lang::solana_program::bpf_loader_upgradeable::{self, UpgradeableLoaderState};
use anchor_lang::solana_program::clock::Clock;
use anchor_lang::solana_program::instruction::Instruction;
use anchor_lang::solana_program::program_option::COption;
use anchor_lang::solana_program::program_pack::Pack;
use anchor_lang::solana_program::system_program;
use anchor_lang::{AccountDeserialize, InstructionData, ToAccountMetas};
use anchor_spl::associated_token::{self, get_associated_token_address};
use anchor_spl::token::spl_token;
use lantern::{state::*, ProposeArgs};
use litesvm::LiteSVM;
use solana_account::Account;
use solana_keypair::Keypair;
use solana_signer::Signer;
use solana_transaction::Transaction;

const UNIT: u64 = 1_000_000;
const DAY: i64 = 86_400;
const T0: i64 = 1_800_000_000;

struct Env {
    svm: LiteSVM,
    authority: Keypair,
    arbitrator: Keypair,
    usdc: Pubkey,
    treasury: Pubkey,
    config: Pubkey,
    cu: Vec<(&'static str, u64)>,
}

fn pda(seeds: &[&[u8]]) -> Pubkey {
    Pubkey::find_program_address(seeds, &lantern::ID).0
}

fn usdc_of(env: &Env, owner: &Pubkey) -> Pubkey {
    get_associated_token_address(owner, &env.usdc)
}

fn token_balance(svm: &LiteSVM, addr: &Pubkey) -> u64 {
    svm.get_account(addr).map(|a| spl_token::state::Account::unpack(&a.data).unwrap().amount).unwrap_or(0)
}

fn mint_supply(svm: &LiteSVM, addr: &Pubkey) -> u64 {
    spl_token::state::Mint::unpack(&svm.get_account(addr).unwrap().data).unwrap().supply
}

fn market(svm: &LiteSVM, addr: &Pubkey) -> Market {
    Market::try_deserialize(&mut &svm.get_account(addr).unwrap().data[..]).unwrap()
}

fn set_time(svm: &mut LiteSVM, ts: i64) {
    let mut c: Clock = svm.get_sysvar();
    c.unix_timestamp = ts;
    c.slot += 10;
    svm.set_sysvar(&c);
}

/// Sends one instruction; on failure returns the program logs so tests can check the error name.
fn send(env: &mut Env, name: &'static str, ix: Instruction, signers: &[&Keypair]) -> Result<(), String> {
    let tx = Transaction::new_signed_with_payer(&[ix], Some(&signers[0].pubkey()), signers, env.svm.latest_blockhash());
    let r = env.svm.send_transaction(tx);
    env.svm.expire_blockhash();
    match r {
        Ok(meta) => {
            env.cu.push((name, meta.compute_units_consumed));
            Ok(())
        }
        Err(f) => Err(format!("{:?}\n{}", f.err, f.meta.logs.join("\n"))),
    }
}

fn expect_err(r: Result<(), String>, code: &str) {
    let e = r.expect_err(&format!("expected {code}"));
    assert!(e.contains(&format!("Error Code: {code}")), "expected {code}, got:\n{e}");
}

fn ix<A: ToAccountMetas, D: InstructionData>(accounts: A, data: D) -> Instruction {
    Instruction { program_id: lantern::ID, accounts: accounts.to_account_metas(None), data: data.data() }
}

/// Program + ProgramData accounts as the upgradeable loader writes them on deploy.
fn deploy_upgradeable(svm: &mut LiteSVM, so: &[u8], upgrade_authority: Pubkey) -> Pubkey {
    let programdata = Pubkey::find_program_address(&[lantern::ID.as_ref()], &bpf_loader_upgradeable::id()).0;
    let mut data = bincode::serialize(&UpgradeableLoaderState::ProgramData { slot: 0, upgrade_authority_address: Some(upgrade_authority) }).unwrap();
    data.resize(UpgradeableLoaderState::size_of_programdata_metadata(), 0);
    data.extend_from_slice(so);
    let lamports = svm.minimum_balance_for_rent_exemption(data.len());
    svm.set_account(programdata, Account { lamports, data, owner: bpf_loader_upgradeable::id(), executable: false, rent_epoch: 0 }).unwrap();
    let data = bincode::serialize(&UpgradeableLoaderState::Program { programdata_address: programdata }).unwrap();
    let lamports = svm.minimum_balance_for_rent_exemption(data.len());
    svm.set_account(lantern::ID, Account { lamports, data, owner: bpf_loader_upgradeable::id(), executable: true, rent_epoch: 0 }).unwrap();
    programdata
}

fn set_mint(svm: &mut LiteSVM, addr: Pubkey, authority: Pubkey) {
    let mut data = vec![0u8; spl_token::state::Mint::LEN];
    spl_token::state::Mint { mint_authority: COption::Some(authority), supply: 0, decimals: 6, is_initialized: true, freeze_authority: COption::None }
        .pack_into_slice(&mut data);
    let lamports = svm.minimum_balance_for_rent_exemption(data.len());
    svm.set_account(addr, Account { lamports, data, owner: spl_token::ID, executable: false, rent_epoch: 0 }).unwrap();
}

fn set_token_account(svm: &mut LiteSVM, addr: Pubkey, mint: Pubkey, owner: Pubkey, amount: u64) {
    let mut data = vec![0u8; spl_token::state::Account::LEN];
    spl_token::state::Account {
        mint,
        owner,
        amount,
        delegate: COption::None,
        state: spl_token::state::AccountState::Initialized,
        is_native: COption::None,
        delegated_amount: 0,
        close_authority: COption::None,
    }
    .pack_into_slice(&mut data);
    let lamports = svm.minimum_balance_for_rent_exemption(data.len());
    svm.set_account(addr, Account { lamports, data, owner: spl_token::ID, executable: false, rent_epoch: 0 }).unwrap();
}

fn params() -> ProtocolParams {
    ProtocolParams {
        fee_bps: 150,
        lp_fee_share_bps: 8_000,
        curve_end_price_bps: 20_000,
        proposal_bond: 25 * UNIT,
        challenge_bond: 100 * UNIT,
        min_target: 1_000 * UNIT,
        max_target: 1_000_000 * UNIT,
        max_funding_period: 14 * DAY,
        min_trading_period: DAY,
        resolution_period: 7 * DAY,
        challenge_period: 2 * DAY,
        arbitration_period: 7 * DAY,
    }
}

/// Fresh chain: program deployed (upgradeable), USDC mint, config initialised by the upgrade authority.
fn setup(wallets: &[&Keypair]) -> Env {
    let mut svm = LiteSVM::new();
    let so = std::fs::read(concat!(env!("CARGO_MANIFEST_DIR"), "/../../target/deploy-v0/lantern.so"))
        .expect("build the v0 test binary first: cargo build-sbf --arch v0 ... --sbf-out-dir target/deploy-v0");
    let authority = Keypair::new();
    let arbitrator = Keypair::new();
    let programdata = deploy_upgradeable(&mut svm, &so, authority.pubkey());
    set_time(&mut svm, T0);

    // USDC at its real mainnet address: the mainnet build accepts no other collateral.
    let usdc = MAINNET_USDC;
    set_mint(&mut svm, usdc, authority.pubkey());

    for k in [&authority, &arbitrator].into_iter().chain(wallets.iter().copied()) {
        svm.airdrop(&k.pubkey(), 10_000_000_000).unwrap();
    }
    let treasury_owner = Pubkey::new_unique();
    let treasury = get_associated_token_address(&treasury_owner, &usdc);
    set_token_account(&mut svm, treasury, usdc, treasury_owner, 0);
    let config = pda(&[CONFIG_SEED]);
    let mut env = Env { svm, authority, arbitrator, usdc, treasury, config, cu: vec![] };
    for k in wallets {
        let a = usdc_of(&env, &k.pubkey());
        set_token_account(&mut env.svm, a, usdc, k.pubkey(), 100_000 * UNIT);
    }

    // Someone other than the upgrade authority can't create the config.
    let impostor = wallets[0];
    let accounts = |auth: Pubkey| lantern::accounts::InitializeConfig {
        authority: auth, config, usdc_mint: usdc, treasury, program_data: programdata, system_program: system_program::ID,
    };
    let r = send(&mut env, "initialize_config", ix(accounts(impostor.pubkey()), lantern::instruction::InitializeConfig { arbitrator: Pubkey::default(), params: params() }), &[impostor]);
    expect_err(r, "NotAuthority");
    let arb = env.arbitrator.pubkey();
    let auth = env.authority.insecure_clone();
    let init = |params: ProtocolParams| lantern::instruction::InitializeConfig { arbitrator: arb, params };

    // The mainnet build refuses any other collateral, and time windows under an hour.
    #[cfg(not(feature = "devnet"))]
    {
        let (fake, owner) = (Pubkey::new_unique(), Pubkey::new_unique());
        let fake_treasury = get_associated_token_address(&owner, &fake);
        set_mint(&mut env.svm, fake, auth.pubkey());
        set_token_account(&mut env.svm, fake_treasury, fake, owner, 0);
        let other_mint = lantern::accounts::InitializeConfig { usdc_mint: fake, treasury: fake_treasury, ..accounts(auth.pubkey()) };
        expect_err(send(&mut env, "initialize_config", ix(other_mint, init(params())), &[&auth]), "InvalidParams");
        let test_windows = ProtocolParams { challenge_period: 60, ..params() };
        expect_err(send(&mut env, "initialize_config", ix(accounts(auth.pubkey()), init(test_windows)), &[&auth]), "InvalidParams");
        let just_under = ProtocolParams { min_trading_period: MIN_WINDOW - 1, ..params() };
        expect_err(send(&mut env, "initialize_config", ix(accounts(auth.pubkey()), init(just_under)), &[&auth]), "InvalidParams");
    }
    send(&mut env, "initialize_config", ix(accounts(auth.pubkey()), init(params())), &[&auth]).unwrap();
    env
}

struct M {
    market: Pubkey,
    vault: Pubkey,
    yes: Pubkey,
    no: Pubkey,
}

fn propose(env: &mut Env, proposer: &Keypair, id: u64, target: u64, yes_price_bps: u16) -> M {
    let market = pda(&[MARKET_SEED, &id.to_le_bytes()]);
    let m = M { market, vault: pda(&[VAULT_SEED, market.as_ref()]), yes: pda(&[YES_SEED, market.as_ref()]), no: pda(&[NO_SEED, market.as_ref()]) };
    let accounts = lantern::accounts::ProposeMarket {
        proposer: proposer.pubkey(), config: env.config, usdc_mint: env.usdc, market, vault: m.vault, yes_mint: m.yes, no_mint: m.no,
        proposer_usdc: usdc_of(env, &proposer.pubkey()), token_program: spl_token::ID, system_program: system_program::ID,
    };
    let args = ProposeArgs {
        question: "Will this test market resolve Yes?".into(), rules_hash: [7; 32], rules_uri: "ar://rules".into(), resolver: proposer.pubkey(),
        funding_deadline: T0 + 7 * DAY, close_ts: T0 + 20 * DAY, target, yes_price_bps,
    };
    send(env, "propose_market", ix(accounts, lantern::instruction::ProposeMarket { args }), &[proposer]).unwrap();
    m
}

fn fund(env: &mut Env, m: &M, who: &Keypair, amount: u64) -> Result<(), String> {
    let accounts = lantern::accounts::Fund {
        backer: who.pubkey(), market: m.market, position: pda(&[LP_SEED, m.market.as_ref(), who.pubkey().as_ref()]), vault: m.vault,
        usdc_mint: env.usdc, backer_usdc: usdc_of(env, &who.pubkey()), token_program: spl_token::ID, system_program: system_program::ID,
    };
    send(env, "fund", ix(accounts, lantern::instruction::Fund { amount, min_lp_out: 0 }), &[who])
}

fn trade_accounts(env: &Env, m: &M, who: &Pubkey) -> lantern::accounts::Trade {
    lantern::accounts::Trade {
        trader: *who, config: env.config, market: m.market, vault: m.vault, yes_mint: m.yes, no_mint: m.no, usdc_mint: env.usdc,
        trader_usdc: usdc_of(env, who), trader_yes: get_associated_token_address(who, &m.yes), trader_no: get_associated_token_address(who, &m.no),
        treasury: env.treasury, token_program: spl_token::ID, associated_token_program: associated_token::ID, system_program: system_program::ID,
    }
}

fn buy(env: &mut Env, m: &M, who: &Keypair, side: Side, amount_in: u64, min_shares_out: u64) -> Result<(), String> {
    let a = trade_accounts(env, m, &who.pubkey());
    send(env, "buy", ix(a, lantern::instruction::Buy { side, amount_in, min_shares_out }), &[who])
}

/// The vault holds exactly what the market owes, and both outcome sides add up to the same pairs.
fn assert_collateral(env: &Env, m: &M) {
    let mk = market(&env.svm, &m.market);
    let vault = token_balance(&env.svm, &m.vault);
    assert_eq!(vault, mk.pairs + mk.lp_fees + mk.proposal_bond_held + mk.challenge_bond_held, "vault must equal pairs + fees + bonds");
    assert_eq!(mint_supply(&env.svm, &m.yes) + mk.yes_reserve + mk.residual_yes, mk.pairs, "Yes side must add up to pairs");
    assert_eq!(mint_supply(&env.svm, &m.no) + mk.no_reserve + mk.residual_no, mk.pairs, "No side must add up to pairs");
}

fn total_usdc(env: &Env, owners: &[&Keypair], extra: &[Pubkey]) -> u64 {
    owners.iter().map(|k| token_balance(&env.svm, &usdc_of(env, &k.pubkey()))).sum::<u64>()
        + extra.iter().map(|a| token_balance(&env.svm, a)).sum::<u64>()
        + token_balance(&env.svm, &env.treasury)
}

#[test]
fn full_market_lifecycle() {
    let (prop, b1, b2, b3, t1, t2, ch) = (Keypair::new(), Keypair::new(), Keypair::new(), Keypair::new(), Keypair::new(), Keypair::new(), Keypair::new());
    let everyone = [&prop, &b1, &b2, &b3, &t1, &t2, &ch];
    let mut env = setup(&everyone);
    let start = total_usdc(&env, &everyone, &[]);

    // ── Propose and fund on the curve.
    let m = propose(&mut env, &prop, 0, 5_000 * UNIT, 6_000);
    expect_err(buy(&mut env, &m, &t1, Side::Yes, 10 * UNIT, 0), "TradingClosed");
    fund(&mut env, &m, &b1, 2_000 * UNIT).unwrap();
    fund(&mut env, &m, &b2, 2_000 * UNIT).unwrap();
    let before = token_balance(&env.svm, &usdc_of(&env, &b3.pubkey()));
    let left = 5_000 * UNIT - market(&env.svm, &m.market).raised;
    fund(&mut env, &m, &b3, 5_000 * UNIT).unwrap(); // more than needed: capped at the target
    assert_eq!(before - token_balance(&env.svm, &usdc_of(&env, &b3.pubkey())), left, "the last backer pays exactly what's left");
    let mk = market(&env.svm, &m.market);
    assert_eq!(mk.state, MarketState::Trading, "graduates in the same instruction");
    assert_eq!(mk.raised, 5_000 * UNIT);
    assert_eq!(mk.lp_supply, mk.supply_at_target);
    let curve = lantern_math::make_curve(5_000 * UNIT, 20_000).unwrap();
    let pos = |k: &Keypair| LpPosition::try_deserialize(&mut &env.svm.get_account(&pda(&[LP_SEED, m.market.as_ref(), k.pubkey().as_ref()])).unwrap().data[..]).unwrap();
    assert_eq!(pos(&b1).shares, lantern_math::curve_buy(&curve, 0, 2_000 * UNIT).unwrap().shares, "on-chain shares match the math crate");
    assert!(pos(&b1).shares > pos(&b3).shares * 2, "early backers get more shares per USDC");
    assert!((mk.no_reserve as f64 / (mk.yes_reserve + mk.no_reserve) as f64 - 0.6).abs() < 1e-6, "trading opens at the proposer's price");
    expect_err(fund(&mut env, &m, &b1, UNIT), "WrongState");

    // ── Trade: buy, slippage guard, pairs, sell.
    let quote = lantern_math::buy(lantern_math::Pool { yes: mk.yes_reserve, no: mk.no_reserve }, lantern_math::Side::Yes, 300 * UNIT, 150).unwrap();
    expect_err(buy(&mut env, &m, &t1, Side::Yes, 300 * UNIT, quote.shares + 1), "SlippageExceeded");
    buy(&mut env, &m, &t1, Side::Yes, 300 * UNIT, quote.shares).unwrap();
    assert_eq!(token_balance(&env.svm, &get_associated_token_address(&t1.pubkey(), &m.yes)), quote.shares, "fills exactly the quote");
    assert_eq!(token_balance(&env.svm, &env.treasury), lantern_math::split_fee(quote.fee, 8_000).1, "protocol gets 20% of the fee");
    buy(&mut env, &m, &t2, Side::No, 450 * UNIT, 0).unwrap();
    let a = trade_accounts(&env, &m, &t1.pubkey());
    send(&mut env, "mint_pair", ix(a, lantern::instruction::MintPair { amount: 100 * UNIT }), &[&t1]).unwrap();
    let a = trade_accounts(&env, &m, &t1.pubkey());
    send(&mut env, "merge_pair", ix(a, lantern::instruction::MergePair { amount: 40 * UNIT }), &[&t1]).unwrap();
    let held = token_balance(&env.svm, &get_associated_token_address(&t1.pubkey(), &m.yes));
    let a = trade_accounts(&env, &m, &t1.pubkey());
    send(&mut env, "sell", ix(a, lantern::instruction::Sell { side: Side::Yes, shares_in: held / 3, min_amount_out: 0 }), &[&t1]).unwrap();
    let a = trade_accounts(&env, &m, &t2.pubkey());
    let r = send(&mut env, "sell", ix(a, lantern::instruction::Sell { side: Side::Yes, shares_in: UNIT, min_amount_out: 0 }), &[&t2]);
    assert!(r.is_err(), "can't sell shares you don't hold");
    assert_collateral(&env, &m);

    // ── Close, resolve, challenge, arbitrate.
    set_time(&mut env.svm, T0 + 20 * DAY);
    expect_err(buy(&mut env, &m, &t1, Side::Yes, 10 * UNIT, 0), "TradingClosed");
    let resolve = |who: &Keypair, outcome: Outcome| ix(lantern::accounts::ProposeResolution { resolver: who.pubkey(), market: m.market }, lantern::instruction::ProposeResolution { outcome });
    expect_err(send(&mut env, "propose_resolution", resolve(&t1, Outcome::Yes), &[&t1]), "NotResolver");
    expect_err(send(&mut env, "propose_resolution", resolve(&prop, Outcome::Unresolved), &[&prop]), "InvalidOutcome");
    send(&mut env, "propose_resolution", resolve(&prop, Outcome::No), &[&prop]).unwrap();
    let finalize = || ix(lantern::accounts::Finalize { market: m.market }, lantern::instruction::Finalize {});
    expect_err(send(&mut env, "finalize", finalize(), &[&t2]), "NotFinalizable");
    let challenge = |who: &Keypair, env: &Env| ix(
        lantern::accounts::Challenge { challenger: who.pubkey(), market: m.market, vault: m.vault, usdc_mint: env.usdc, challenger_usdc: usdc_of(env, &who.pubkey()), token_program: spl_token::ID },
        lantern::instruction::Challenge {},
    );
    let c = challenge(&ch, &env);
    send(&mut env, "challenge", c, &[&ch]).unwrap();
    let c = challenge(&t2, &env);
    expect_err(send(&mut env, "challenge", c, &[&t2]), "WrongState");
    assert_collateral(&env, &m);
    let arbitrate = |who: Pubkey, env: &Env| ix(lantern::accounts::Arbitrate { arbitrator: who, config: env.config, market: m.market }, lantern::instruction::Arbitrate { outcome: Outcome::Yes });
    let a = arbitrate(t1.pubkey(), &env);
    expect_err(send(&mut env, "arbitrate", a, &[&t1]), "NotArbitrator");
    let arb = env.arbitrator.insecure_clone();
    let a = arbitrate(arb.pubkey(), &env);
    send(&mut env, "arbitrate", a, &[&arb]).unwrap();
    let mk = market(&env.svm, &m.market);
    assert_eq!((mk.state, mk.outcome), (MarketState::Settled, Outcome::Yes));

    // ── Settle: redeem, LP claims, bonds.
    for t in [&t1, &t2] {
        let a = lantern::accounts::Redeem {
            owner: t.pubkey(), market: m.market, vault: m.vault, yes_mint: m.yes, no_mint: m.no, usdc_mint: env.usdc, owner_usdc: usdc_of(&env, &t.pubkey()),
            owner_yes: get_associated_token_address(&t.pubkey(), &m.yes), owner_no: get_associated_token_address(&t.pubkey(), &m.no), token_program: spl_token::ID,
        };
        let yes = token_balance(&env.svm, &a.owner_yes);
        let before = token_balance(&env.svm, &a.owner_usdc);
        send(&mut env, "redeem", ix(a, lantern::instruction::Redeem {}), &[t]).unwrap();
        assert_eq!(token_balance(&env.svm, &usdc_of(&env, &t.pubkey())) - before, yes, "each Yes share pays exactly 1 USDC");
    }
    for b in [&b1, &b2, &b3] {
        let a = lantern::accounts::ClaimLp {
            owner: b.pubkey(), market: m.market, position: pda(&[LP_SEED, m.market.as_ref(), b.pubkey().as_ref()]), vault: m.vault, usdc_mint: env.usdc,
            owner_usdc: usdc_of(&env, &b.pubkey()), token_program: spl_token::ID,
        };
        send(&mut env, "claim_lp", ix(a, lantern::instruction::ClaimLp {}), &[b]).unwrap();
    }
    for k in [&prop, &ch] {
        let a = lantern::accounts::ClaimBond { claimant: k.pubkey(), market: m.market, vault: m.vault, usdc_mint: env.usdc, claimant_usdc: usdc_of(&env, &k.pubkey()), token_program: spl_token::ID };
        send(&mut env, "claim_bond", ix(a, lantern::instruction::ClaimBond {}), &[k]).unwrap();
    }
    let left = token_balance(&env.svm, &m.vault);
    assert!(left <= 10, "only rounding dust stays in the vault, got {left}");
    assert_eq!(total_usdc(&env, &everyone, &[m.vault]), start, "no USDC created or destroyed");

    let mut seen = std::collections::BTreeMap::new();
    for (n, cu) in &env.cu {
        let e = seen.entry(*n).or_insert(0u64);
        *e = (*e).max(*cu);
    }
    println!("max compute units per instruction: {seen:?}");
    assert!(seen.values().all(|&cu| cu < 200_000), "every instruction fits the default compute budget");
}

#[test]
fn failed_funding_refunds_exactly() {
    let (prop, x, y) = (Keypair::new(), Keypair::new(), Keypair::new());
    let mut env = setup(&[&prop, &x, &y]);
    let before: Vec<u64> = [&prop, &x, &y].iter().map(|k| token_balance(&env.svm, &usdc_of(&env, &k.pubkey()))).collect();
    let m = propose(&mut env, &prop, 0, 10_000 * UNIT, 5_000);
    fund(&mut env, &m, &x, 1_234_560_000).unwrap();
    fund(&mut env, &m, &y, 777 * UNIT).unwrap();
    let cancel = || ix(lantern::accounts::CancelUnfunded { market: m.market }, lantern::instruction::CancelUnfunded {});
    expect_err(send(&mut env, "cancel_unfunded", cancel(), &[&x]), "FundingStillOpen");
    set_time(&mut env.svm, T0 + 7 * DAY);
    expect_err(fund(&mut env, &m, &x, UNIT), "FundingClosed");
    send(&mut env, "cancel_unfunded", cancel(), &[&x]).unwrap();
    for k in [&x, &y] {
        let a = lantern::accounts::Refund {
            backer: k.pubkey(), market: m.market, position: pda(&[LP_SEED, m.market.as_ref(), k.pubkey().as_ref()]), vault: m.vault, usdc_mint: env.usdc,
            backer_usdc: usdc_of(&env, &k.pubkey()), token_program: spl_token::ID,
        };
        send(&mut env, "refund", ix(a, lantern::instruction::Refund {}), &[k]).unwrap();
    }
    let a = lantern::accounts::ClaimBond { claimant: prop.pubkey(), market: m.market, vault: m.vault, usdc_mint: env.usdc, claimant_usdc: usdc_of(&env, &prop.pubkey()), token_program: spl_token::ID };
    send(&mut env, "claim_bond", ix(a, lantern::instruction::ClaimBond {}), &[&prop]).unwrap();
    let after: Vec<u64> = [&prop, &x, &y].iter().map(|k| token_balance(&env.svm, &usdc_of(&env, &k.pubkey()))).collect();
    assert_eq!(before, after, "everyone gets back exactly what they paid");
    assert_eq!(token_balance(&env.svm, &m.vault), 0);
}

#[test]
fn silent_resolver_settles_invalid_at_half() {
    let (prop, a, b) = (Keypair::new(), Keypair::new(), Keypair::new());
    let mut env = setup(&[&prop, &a, &b]);
    let m = propose(&mut env, &prop, 0, 2_000 * UNIT, 5_000);
    fund(&mut env, &m, &a, 2_000 * UNIT).unwrap();
    buy(&mut env, &m, &b, Side::Yes, 100 * UNIT, 0).unwrap();
    let shares = token_balance(&env.svm, &get_associated_token_address(&b.pubkey(), &m.yes));
    let resolve_by = market(&env.svm, &m.market).resolve_by;
    let finalize = || ix(lantern::accounts::Finalize { market: m.market }, lantern::instruction::Finalize {});
    set_time(&mut env.svm, resolve_by);
    expect_err(send(&mut env, "finalize", finalize(), &[&a]), "NotFinalizable");
    set_time(&mut env.svm, resolve_by + 1);
    send(&mut env, "finalize", finalize(), &[&a]).unwrap();
    assert_eq!(market(&env.svm, &m.market).outcome, Outcome::Invalid);
    let r = lantern::accounts::Redeem {
        owner: b.pubkey(), market: m.market, vault: m.vault, yes_mint: m.yes, no_mint: m.no, usdc_mint: env.usdc, owner_usdc: usdc_of(&env, &b.pubkey()),
        owner_yes: get_associated_token_address(&b.pubkey(), &m.yes), owner_no: get_associated_token_address(&b.pubkey(), &m.no), token_program: spl_token::ID,
    };
    let before = token_balance(&env.svm, &usdc_of(&env, &b.pubkey()));
    send(&mut env, "redeem", ix(r, lantern::instruction::Redeem {}), &[&b]).unwrap();
    assert_eq!(token_balance(&env.svm, &usdc_of(&env, &b.pubkey())) - before, shares / 2);
    let c = lantern::accounts::ClaimBond { claimant: prop.pubkey(), market: m.market, vault: m.vault, usdc_mint: env.usdc, claimant_usdc: usdc_of(&env, &prop.pubkey()), token_program: spl_token::ID };
    expect_err(send(&mut env, "claim_bond", ix(c, lantern::instruction::ClaimBond {}), &[&prop]), "NothingToClaim");
}
