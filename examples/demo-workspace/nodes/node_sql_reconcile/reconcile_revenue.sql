-- 供应链履约 vs 财务结算双表日级对账 SQL（含跨境汇率折算）
WITH scm_agg AS (
    SELECT
        order_no,
        sku_id,
        channel_code,
        currency_code,
        MIN(ship_date) AS ship_date,
        SUM(pay_amount_orig) AS scm_orig_amt
    FROM dwd_scm_order_fulfill
    WHERE dt BETWEEN '2026-12-01' AND '2026-12-23'
      AND is_test_merchant = 0
      AND fulfill_status IN ('SHIPPED', 'SIGNED')
    GROUP BY order_no, sku_id, channel_code, currency_code
),
fin_agg AS (
    SELECT
        order_no,
        sku_id,
        MAX(settle_date) AS settle_date,
        SUM(settle_amount_cny) AS fin_cny_amt
    FROM dwd_fin_settlement_detail
    WHERE settle_date BETWEEN '2026-12-01' AND '2026-12-23'
      AND bill_type <> 'REVERSAL_DRAFT'
    GROUP BY order_no, sku_id
)
SELECT
    s.channel_code,
    COUNT(*) AS order_sku_cnt,
    ROUND(SUM(s.scm_orig_amt * COALESCE(fx.mid_rate, 1.0)), 2) AS scm_cny_amt,
    ROUND(SUM(COALESCE(f.fin_cny_amt, 0)), 2) AS fin_cny_amt,
    ROUND(
        ABS(SUM(s.scm_orig_amt * COALESCE(fx.mid_rate, 1.0)) - SUM(COALESCE(f.fin_cny_amt, 0)))
        * 100.0 / NULLIF(SUM(COALESCE(f.fin_cny_amt, 0)), 0),
        4
    ) AS diff_rate_pct
FROM scm_agg s
LEFT JOIN fin_agg f
    ON s.order_no = f.order_no
   AND s.sku_id = f.sku_id
LEFT JOIN dim_channel_fx_rate fx
    ON s.currency_code = fx.currency_code
   AND fx.rate_date = DATE_SUB(COALESCE(f.settle_date, s.ship_date), INTERVAL 1 DAY)
GROUP BY s.channel_code
ORDER BY diff_rate_pct DESC;
