CREATE TABLE IF NOT EXISTS bescom_component_stock_history (
    id BIGSERIAL PRIMARY KEY,
    component_id INTEGER NOT NULL
        REFERENCES bescom_components(component_id) ON DELETE RESTRICT,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    received_date DATE NOT NULL,
    recorded_by TEXT,
    created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bescom_stock_history_date
ON bescom_component_stock_history(received_date);

CREATE INDEX IF NOT EXISTS idx_bescom_stock_history_component
ON bescom_component_stock_history(component_id);