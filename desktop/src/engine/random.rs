//! RNG modes. Port of `engine/random.ts`.

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum RandomMode {
    #[default]
    Random,
    Seeded,
    Deterministic,
}

impl RandomMode {
    pub fn as_str(self) -> &'static str {
        match self {
            RandomMode::Random => "random",
            RandomMode::Seeded => "seeded",
            RandomMode::Deterministic => "deterministic",
        }
    }

    pub fn from_str(value: &str) -> RandomMode {
        match value {
            "seeded" => RandomMode::Seeded,
            "deterministic" => RandomMode::Deterministic,
            _ => RandomMode::Random,
        }
    }
}

const DEFAULT_SEED: u32 = 123_456_789;
const MIX_CONSTANT: u32 = 0x6d2b_79f5;

/// `mulberry32`-style mixer, matching `createRng` in `random.ts`.
pub fn mix(state: &mut u32) -> f64 {
    *state = state.wrapping_add(MIX_CONSTANT);
    let mut x = *state;
    x = (x ^ (x >> 15)).wrapping_mul(x | 1);
    x ^= x.wrapping_add((x ^ (x >> 7)).wrapping_mul(x | 61));
    let mixed = x ^ (x >> 14);
    mixed as f64 / 4_294_967_296.0
}

/// Returns a `[0, 1)` generator for the requested mode.
pub fn create_rng(mode: RandomMode, seed: u64) -> Box<dyn FnMut() -> f64> {
    match mode {
        RandomMode::Random => {
            let mut state = system_seed();
            Box::new(move || mix(&mut state))
        }
        RandomMode::Seeded => {
            let mut state = seed as u32;
            Box::new(move || mix(&mut state))
        }
        RandomMode::Deterministic => {
            let mut state = DEFAULT_SEED;
            Box::new(move || mix(&mut state))
        }
    }
}

fn system_seed() -> u32 {
    use std::time::{SystemTime, UNIX_EPOCH};
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.subsec_nanos() ^ elapsed.as_secs() as u32)
        .unwrap_or(0x9e37_79b9);
    nanos ^ 0x9e37_79b9
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seeded_rng_is_reproducible_and_in_range() {
        let mut a = create_rng(RandomMode::Seeded, 42);
        let mut b = create_rng(RandomMode::Seeded, 42);
        for _ in 0..64 {
            let left = a();
            let right = b();
            assert_eq!(left, right);
            assert!((0.0..1.0).contains(&left));
        }
    }

    #[test]
    fn deterministic_mode_ignores_the_seed() {
        let mut a = create_rng(RandomMode::Deterministic, 1);
        let mut b = create_rng(RandomMode::Deterministic, 999_999);
        assert_eq!(a(), b());
    }

    #[test]
    fn random_mode_is_not_a_constant() {
        let mut rng = create_rng(RandomMode::Random, 0);
        let first: Vec<f64> = (0..8).map(|_| rng()).collect();
        assert!(first.windows(2).any(|pair| pair[0] != pair[1]));
    }
}
