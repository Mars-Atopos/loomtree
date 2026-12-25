# 全局数据字典与核心事实（Pinned Knowledge Board）

> 从已完成分支钉选的静态资产，不随执行过程折叠而被淹没。

## 1. 核心底表与关联关系

| 表名 | 所属域 | 主键 / 关联键 | 关键过滤口径 |
| :--- | :--- | :--- | :--- |
| `dwd_scm_order_fulfill` | 供应链 | `(order_no, sku_id)` | `is_test_merchant = 0 AND fulfill_status IN ('SHIPPED', 'SIGNED')` |
| `dwd_fin_settlement_detail` | 财务 | `(order_no, sku_id, settle_seq)` | `bill_type != 'REVERSAL_DRAFT'`，按 `settle_date` 分区 |
| `dim_channel_fx_rate` | 公共维表 | `(currency_code, rate_date)` | 跨境单据统一折算为 CNY，使用 `T-1` 央行中间价 |

## 2. 已确认的避坑结论

- **禁止直接按 `order_no` 做 1:1 关联**：同一订单拆包履约会产生多条 SKU 明细，必须按 `(order_no, sku_id)` 先聚合再关联，否则财务金额会翻倍。
- **已证伪方案**：曾尝试用 `ods_erp_raw_log` 补全历史缺失物流单号，实测该表 2026-10 之前存在 18% 截断丢数，已弃用（详见 `@node_falsified_erp`）。
