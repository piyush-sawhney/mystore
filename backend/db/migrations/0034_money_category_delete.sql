-- Categories are merchant-owned rows, so owners/managers can delete a bucket
-- they never use (for example Rent, for a home-based business). The API checks
-- the same RBAC permission as editing, and refuses while expenses still point
-- at the row (hiding it is the safe path then).
GRANT DELETE ON money_categories TO app_runtime;
