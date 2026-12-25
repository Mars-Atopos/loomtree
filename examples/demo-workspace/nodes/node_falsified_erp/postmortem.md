# 证伪记录：ods_erp_raw_log 不可用原因

- 抽检 2026-09 历史分区共 120 万条记录，发现 `payload_json` 超长截断比例达 `18.3%`。
- 重推消息未做去重，同一 `order_no` 最多出现 7 条状态不一致快照。
- **避坑结论**：如需补全物流状态，应直接回查 `dwd_wms_parcel_track`，不再碰 `ods_erp_raw_log`。
