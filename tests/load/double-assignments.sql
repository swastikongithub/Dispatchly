-- Riders with more than one order they haven't finished. Run it after orders.js: it must return no
-- rows (the invariant of ConcurrencyTests, PLAN.md §3.5).
--
--   docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < tests/load/double-assignments.sql
SELECT rider_id, count(*) AS active_orders
FROM orders
WHERE rider_id IS NOT NULL AND status NOT IN ('Delivered', 'Cancelled')
GROUP BY rider_id
HAVING count(*) > 1;
