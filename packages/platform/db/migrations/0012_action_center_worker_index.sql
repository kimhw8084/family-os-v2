-- Keep worker polling and per-household action projection scans bounded to relevant events.
CREATE INDEX action_center_pending_by_household
  ON event_outbox(household_id, recorded_at, event_id)
  WHERE event_type IN ('action.changed', 'deadline.changed');
