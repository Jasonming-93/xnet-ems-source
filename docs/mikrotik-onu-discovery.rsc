# ==============================================================================
# X-NET EMS — MikroTik RouterOS 7 ONU Auto-Discovery Reporter
# ==============================================================================
# 适用场景：
#   - 每个区域的 MikroTik Hotspot 网桥上配置管理段 172.16.x.0/24
#   - ONU 固定管理 IP 范围为 .10 - .253
#   - MikroTik 已有 onu-probe 脚本每 30 秒 ip-scan 探活管理段（刷新 ARP 表）
#   - 本脚本每 5 分钟执行一次（可与 host-sync 同周期），收集 ARP + Hotspot Host
#     中落在该管理段且位于 .10-.253 的 IP + MAC，通过 HTTP POST JSON 上报给 X-NET EMS。
#
# EMS 侧行为：
#   - 已知 MAC：更新 inventory_assets 的 last_seen_at / 在线状态
#   - 同 IP 换 MAC：在库存中心“待确认发现”中标红/标黄触发【换机提醒】
#   - 新 MAC：进入“待确认发现”队列，由管理员一键确认入账或忽略（不直接污染正式台账）
#
# 部署方法（在每台区域 MikroTik 的 Terminal 中粘贴执行，修改顶部 6 个参数）：
# ==============================================================================

/system/script/remove [find name="xnet-ems-onu-discovery"]

/system/script/add name="xnet-ems-onu-discovery" dont-require-permissions=no policy=read,test,policy source={
    # ── 1. 按区域修改以下配置参数 ──────────────────────────────────────────
    :local emsUrl "http://YOUR_EMS_HOST:3001/api/xnet/discovery/report"
    :local emsSecret "REPLACE_WITH_SHARED_SECRET"
    :local regionName "Area-10"
    :local hotspotBridge "bridge-hotspot"
    :local subnetPrefix "172.16.10."
    :local minHost 10
    :local maxHost 253
    :local batchSize 35

    # ── 2. 从 ARP 表与 Hotspot Host 收集 .10-.253 管理段活跃设备（按 MAC 去重）──
    :local prefixLen [:len $subnetPrefix]
    :local seenMacs ({})
    :local hostList ({})

    # 2a. 扫描 ARP 表（onu-probe 每 30s ip-scan 会刷新有效 ARP 条目）
    :foreach a in=[/ip/arp/find where interface=$hotspotBridge and disabled=no and invalid=no] do={
        :local ip [/ip/arp/get $a address]
        :local mac [/ip/arp/get $a mac-address]
        :local status [/ip/arp/get $a status]
        :if ([:len $mac] > 0 && $status != "failed" && $status != "incomplete") do={
            :if ([:pick $ip 0 $prefixLen] = $subnetPrefix) do={
                :local lastOctet [:tonum [:pick $ip $prefixLen [:len $ip]]]
                :if ($lastOctet >= $minHost && $lastOctet <= $maxHost) do={
                    :if ([:typeof ($seenMacs->$mac)] = "nothing") do={
                        :set ($seenMacs->$mac) $ip
                        :set ($hostList->[:len $hostList]) ({ "ip"=$ip; "mac"=$mac; "iface"=$hotspotBridge })
                    }
                }
            }
        }
    }

    # 2b. 补充扫描 Hotspot Host 表（兜底尚未出现在 ARP 的条目）
    :foreach h in=[/ip/hotspot/host/find] do={
        :local ip [/ip/hotspot/host/get $h address]
        :local mac [/ip/hotspot/host/get $h mac-address]
        :if ([:len $mac] > 0 && [:len $ip] > 0) do={
            :if ([:pick $ip 0 $prefixLen] = $subnetPrefix) do={
                :local lastOctet [:tonum [:pick $ip $prefixLen [:len $ip]]]
                :if ($lastOctet >= $minHost && $lastOctet <= $maxHost) do={
                    :if ([:typeof ($seenMacs->$mac)] = "nothing") do={
                        :set ($seenMacs->$mac) $ip
                        :set ($hostList->[:len $hostList]) ({ "ip"=$ip; "mac"=$mac; "iface"=$hotspotBridge })
                    }
                }
            }
        }
    }

    :local total [:len $hostList]
    :if ($total = 0) do={
        :log info ("[xnet-ems-discovery] region=" . $regionName . " found 0 ONU hosts in " . $subnetPrefix . $minHost . "-" . $maxHost)
        :return ""
    }

    # ── 3. 分批构造 JSON 并使用 /tool/fetch POST 上报（避免单条字符串超长）──
    :local headers ("Content-Type: application/json,X-EMS-Secret: " . $emsSecret)
    :local idx 0
    :local batchNum 0

    :while ($idx < $total) do={
        :set batchNum ($batchNum + 1)
        :local jsonItems ""
        :local countInBatch 0

        :while ($idx < $total && $countInBatch < $batchSize) do={
            :local entry ($hostList->$idx)
            :local itemJson ("{\"ip\":\"" . ($entry->"ip") . "\",\"mac\":\"" . ($entry->"mac") . "\",\"interface\":\"" . ($entry->"iface") . "\"}")
            :if ($countInBatch > 0) do={
                :set jsonItems ($jsonItems . "," . $itemJson)
            } else={
                :set jsonItems $itemJson
            }
            :set idx ($idx + 1)
            :set countInBatch ($countInBatch + 1)
        }

        # 仅当全部设备一次性发完时标记 full_snapshot=true，否则分批增量更新 last_seen
        :local isFull "false"
        :if ($batchNum = 1 && $idx >= $total) do={
            :set isFull "true"
        }

        :local payload ("{\"region\":\"" . $regionName . "\",\"source\":\"mikrotik-ros7\",\"full_snapshot\":" . $isFull . ",\"hosts\":[" . $jsonItems . "]}")

        :do {
            /tool/fetch url=$emsUrl http-method=post http-header-field=$headers http-data=$payload output=none check-certificate=no
            :log info ("[xnet-ems-discovery] region=" . $regionName . " batch=" . $batchNum . " sent=" . $countInBatch)
        } on-error={
            :log warning ("[xnet-ems-discovery] region=" . $regionName . " batch=" . $batchNum . " HTTP POST failed to " . $emsUrl)
        }
    }
}

# ── 4. 注册每 5 分钟定时调度任务 ────────────────────────────────────────────
/system/scheduler/remove [find name="xnet-ems-onu-discovery-5m"]
/system/scheduler/add name="xnet-ems-onu-discovery-5m" interval=5m start-time=startup on-event="xnet-ems-onu-discovery" policy=read,test,policy
