-- The checkout declaration: subscribing for a business or trade, or as a consumer.
-- Only consumers have the statutory 14-day right to cancel; a customer who is in fact
-- a consumer keeps it whatever they chose. Additive: existing rows stay NULL (unknown).
ALTER TABLE terms_acceptances ADD COLUMN customer_type TEXT CHECK (customer_type IS NULL OR customer_type IN ('business','consumer'));
