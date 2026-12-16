"""The whole analysis as one call: canonical per-measurement rows in, report
summary (JSON-serializable dict) out. Used by the CLI (rows from a sheet) and
by the web app's worker (rows from the database)."""
from __future__ import annotations

import pandas as pd

from . import config, cycles, features, fitness_model, heart_rate_model, report_data, sessions, validation


def analyze(raw_df: pd.DataFrame, cycle_defs: list[dict], seed: int = 0) -> dict:
    """raw_df: one row per lactate measurement in the canonical schema of
    ingest.load(). cycle_defs: [{"id", "label", "start_date", "end_date"}]."""
    sessioned_df = sessions.assign_sessions(raw_df)
    cycled_df = cycles.attach_cycle_labels(sessioned_df, cycle_defs)
    feature_df = features.build_feature_frame(cycled_df)

    validation_report = validation.build_validation_report(feature_df)
    fit = fitness_model.fit(feature_df, seed=seed)
    fitness_summary = fitness_model.summarize(fit, config.TARGET_LACTATE_LEVELS)
    heart_rate_summary = heart_rate_model.fit_and_summarize(feature_df, config.TARGET_LACTATE_LEVELS)
    return report_data.build_summary(feature_df, validation_report, fitness_summary, cycle_defs, heart_rate_summary)
