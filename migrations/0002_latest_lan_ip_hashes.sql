-- 迁移：将采集器出口 IP 哈希合并存入 D1 latest 表，避免每分钟写入 KV 触及免费额度上限
ALTER TABLE latest ADD COLUMN lan_ip_hashes TEXT NOT NULL DEFAULT '[]';
