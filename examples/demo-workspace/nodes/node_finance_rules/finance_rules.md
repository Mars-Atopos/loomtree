# 财务退款与冲红口径待确认清单

## 已明确规则
- `bill_type = 'NORMAL'`：正常正向收入确认，金额为正。
- `bill_type = 'FULL_REFUND'`：整单退款，按原 `order_no + sku_id` 生成负数红冲记录。
- `bill_type = 'REVERSAL_DRAFT'`：草稿态预冲红，**必须剔除**。

## 当前阻塞问题
1. **部分退款（`PARTIAL_REFUND`）**：当同一订单发生两次部分退款时，`settle_seq` 是递增还是覆写？
2. **跨月退款归属**：12 月发货、次年 1 月确认退款的记录，对账口径是否回溯扣减 12 月收入？
