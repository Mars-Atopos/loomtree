-- 校验供应链履约底表主键唯一性与赠品 0 元单占比
SELECT
    dt,
    COUNT(*) AS total_rows,
    COUNT(DISTINCT CONCAT(order_no, '#', sku_id)) AS distinct_keys,
    COUNT(*) - COUNT(DISTINCT CONCAT(order_no, '#', sku_id)) AS dup_rows,
    ROUND(
        SUM(CASE WHEN pay_amount_cny = 0 THEN 1 ELSE 0 END) * 100.0 / NULLIF(COUNT(*), 0),
        2
    ) AS zero_amount_pct
FROM dwd_scm_order_fulfill
WHERE dt BETWEEN '2026-12-01' AND '2026-12-20'
  AND is_test_merchant = 0
  AND fulfill_status IN ('SHIPPED', 'SIGNED')
GROUP BY dt
ORDER BY dt DESC
LIMIT 10;
