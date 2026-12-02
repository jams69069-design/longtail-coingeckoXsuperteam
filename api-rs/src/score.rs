//! Treasury Risk Score. Mirrors the former `score.ts` line by line.
use serde::Serialize;

pub const SCORE_WEIGHTS: [(&str, f64); 4] = [("sigma", 0.4), ("exposure", 0.3), ("mnav", 0.2), ("flow", 0.1)];

/// `Math.min(max, Math.max(min, n))`: NaN stays NaN.
fn clamp(n: f64, min: f64, max: f64) -> f64 {
    if n.is_nan() {
        return n;
    }
    n.max(min).min(max)
}

pub fn real_vol(prices: &[f64]) -> Option<f64> {
    let mut returns: Vec<f64> = Vec::new();
    for i in 1..prices.len() {
        let (prev, next) = (prices[i - 1], prices[i]);
        if prev > 0.0 && next > 0.0 {
            returns.push((next / prev).ln());
        }
    }
    if returns.len() < 2 {
        return None;
    }
    let mean = returns.iter().fold(0.0, |s, v| s + v) / returns.len() as f64;
    let variance = returns.iter().fold(0.0, |s, v| s + (v - mean) * (v - mean)) / (returns.len() - 1) as f64;
    Some(variance.sqrt() * 365f64.sqrt())
}

pub struct ScoreInput {
    pub entry: f64,
    pub price: f64,
    pub vol30: Option<f64>,
    pub crypto_value: f64,
    pub entity_value: Option<f64>,
    pub flow: Option<f64>,
}

#[derive(Serialize, Debug, Clone, Copy)]
pub struct Drivers {
    pub sigma: f64,
    pub exposure: f64,
    pub mnav: f64,
    pub flow: f64,
}

#[derive(Debug, Clone, Copy)]
pub struct Score {
    pub cushion: Option<f64>,
    pub sigma: Option<f64>,
    pub exposure: Option<f64>,
    pub mnav: Option<f64>,
    pub drivers: Drivers,
    /// `Math.round` of the weighted mix, so it can be NaN like in JS.
    pub score: f64,
}

pub fn treasury_score(input: &ScoreInput) -> Score {
    let cushion = if input.entry > 0.0 && input.price > 0.0 { Some(1.0 - input.entry / input.price) } else { None };
    let horizon = 30.0 / 365.0;
    let sigma = match (cushion, input.vol30) {
        (Some(c), Some(v)) if v > 0.0 => Some(c / (v * f64::sqrt(horizon))),
        _ => None,
    };
    let exposure = match input.entity_value {
        Some(e) if e > 0.0 => Some(input.crypto_value / e),
        _ => None,
    };
    let mnav = match input.entity_value {
        Some(e) if input.crypto_value > 0.0 => Some(e / input.crypto_value),
        _ => None,
    };
    let drivers = Drivers {
        sigma: sigma.map_or(0.0, |s| clamp(1.0 - s / 4.0, 0.0, 1.0)),
        exposure: exposure.map_or(0.0, |e| clamp(e, 0.0, 1.0)),
        mnav: mnav.map_or(0.0, |m| clamp((2.2 - m) / 1.6, 0.0, 1.0)),
        flow: input.flow.map_or(0.0, |f| clamp(-f / 0.15, 0.0, 1.0)),
    };
    let values = [drivers.sigma, drivers.exposure, drivers.mnav, drivers.flow];
    let mut sum = 0.0;
    for (i, (_, weight)) in SCORE_WEIGHTS.iter().enumerate() {
        sum += weight * values[i];
    }
    let raw = 100.0 * sum;
    // JS Math.round: half rounds toward +infinity.
    let score = if raw.is_finite() { (raw + 0.5).floor() } else { raw };
    Score { cushion, sigma, exposure, mnav, drivers, score }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn close(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-9
    }

    #[test]
    fn weights_use_the_documented_mix_and_sum_to_one() {
        let keys: Vec<_> = SCORE_WEIGHTS.iter().map(|(k, _)| *k).collect();
        assert_eq!(keys, ["sigma", "exposure", "mnav", "flow"]);
        let weights: Vec<_> = SCORE_WEIGHTS.iter().map(|(_, w)| *w).collect();
        assert_eq!(weights, [0.4, 0.3, 0.2, 0.1]);
        assert!(close(weights.iter().sum::<f64>(), 1.0));
    }

    #[test]
    fn missing_flow_is_a_zero_driver_and_score_is_rounded() {
        let r = treasury_score(&ScoreInput {
            entry: 80.0,
            price: 100.0,
            vol30: Some(0.5),
            crypto_value: 1_000_000_000.0,
            entity_value: Some(2_000_000_000.0),
            flow: None,
        });
        assert!(close(r.cushion.unwrap(), 0.2));
        assert!(close(r.exposure.unwrap(), 0.5));
        assert!(close(r.mnav.unwrap(), 2.0));
        assert_eq!(r.drivers.flow, 0.0);
        assert!(close(r.drivers.exposure, 0.5));
        assert!(close(r.drivers.mnav, (2.2 - 2.0) / 1.6));
        let sigma = 0.2 / (0.5 * (30.0f64 / 365.0).sqrt());
        assert!(close(r.sigma.unwrap(), sigma));
        assert!(close(r.drivers.sigma, 1.0 - sigma / 4.0));
        let raw = 100.0 * (0.4 * r.drivers.sigma + 0.3 * r.drivers.exposure + 0.2 * r.drivers.mnav + 0.1 * r.drivers.flow);
        assert_eq!(r.score, raw.round());
        assert_eq!(r.score.fract(), 0.0);
    }

    #[test]
    fn drivers_are_clamped_to_zero_one() {
        let high = treasury_score(&ScoreInput {
            entry: 10.0,
            price: 100.0,
            vol30: Some(0.01),
            crypto_value: 5_000_000_000.0,
            entity_value: Some(1_000_000_000.0),
            flow: Some(-1.0),
        });
        assert_eq!(high.drivers.sigma, 0.0);
        assert_eq!(high.drivers.exposure, 1.0);
        assert_eq!(high.drivers.mnav, 1.0);
        assert_eq!(high.drivers.flow, 1.0);
        assert_eq!(high.score, 60.0);

        let low = treasury_score(&ScoreInput {
            entry: 100.0,
            price: 80.0,
            vol30: Some(0.5),
            crypto_value: 1_000_000_000.0,
            entity_value: Some(5_000_000_000.0),
            flow: Some(1.0),
        });
        assert!(low.cushion.unwrap() < 0.0);
        assert_eq!(low.drivers.mnav, 0.0);
        assert_eq!(low.drivers.flow, 0.0);
        assert!(close(low.drivers.exposure, 0.2));
    }

    #[test]
    fn missing_inputs_give_zero_drivers() {
        let r = treasury_score(&ScoreInput { entry: 0.0, price: 0.0, vol30: None, crypto_value: 0.0, entity_value: None, flow: None });
        assert!(r.cushion.is_none() && r.sigma.is_none() && r.exposure.is_none() && r.mnav.is_none());
        assert_eq!((r.drivers.sigma, r.drivers.exposure, r.drivers.mnav, r.drivers.flow), (0.0, 0.0, 0.0, 0.0));
        assert_eq!(r.score, 0.0);
    }

    #[test]
    fn real_vol_needs_at_least_three_prices() {
        assert!(real_vol(&[]).is_none());
        assert!(real_vol(&[100.0]).is_none());
        assert!(real_vol(&[100.0, 110.0]).is_none());
    }

    #[test]
    fn real_vol_is_zero_for_a_flat_series_and_positive_otherwise() {
        assert_eq!(real_vol(&[100.0, 100.0, 100.0]), Some(0.0));
        assert!(real_vol(&[100.0, 110.0, 100.0, 110.0]).unwrap() > 0.0);
    }
}
