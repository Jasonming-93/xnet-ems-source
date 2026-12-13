# ==============================================================================
# X-NET EMS — MikroTik RouterOS 7 ONU & PPPoE Auto-Discovery Reporter
# ==============================================================================
# 适用场景：
#   - 每个区域的 MikroTik Hotspot 网桥上配置管理段 172.16.x.0/24
#   - ONU 固定管理 IP 范围为 .10 - .253
#   - MikroTik 已有 onu-probe 脚本每 30 秒 ip-scan 探活管理段（刷新 ARP 表）
#   - 本脚本每 5 分钟执行一次（可与 host-sync 同周期）：
#       1) 收集 ARP + Hotspot Host 中落在该管理段 .10-.253 的 ONU IP + MAC；
#       2) 从 /ppp/active 收集当前在线 PPPoE 客户（name、address、caller-id、uptime、service）；
#          【安全约束】绝不读取 /ppp/secret，绝不读取或上报任何密码/密钥！
#       3) 通过同一个 HTTP POST JSON（含 hosts 与 pppoe 数组）上报给 X-NET EMS。
#
# EMS 侧行为：
#   - ONU（hosts）：
#       * 已知 MAC：更新 inventory_assets 的 last_seen_at / 在线状态
#       * 同 IP 换 MAC：在库存中心“待确认发现”中触发【换机提醒】
#       * 新 MAC：进入“待确认发现”队列，由管理员一键确认入账或忽略
#   - PPPoE 客户（pppoe，向后兼容旧版不含 pppoe 字段的上报）：
#       * 按「区域 + 用户名」唯一 upsert PPPoE 客户台账（device_type=pppoe_customer）与监控
#       * 自动打上区域标签 + PPPoE 标签并加入 X NET 状态页对应区域分组
#       * 本次完整上报未出现的该区域 PPPoE 客户自动标记离线
#
# 部署方法（在每台区域 MikroTik 的 Terminal 中粘贴执行，修改顶部配置参数）：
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
    :local pppoeBatchSize 30

    # ── 2. 从 ARP 表与 Hotspot Host 收集 .10-.253 管理段活跃 ONU（按 MAC 去重）──
    :local prefixLen [:len $subnetPrefix]
    :local seenMacs ({})
    :local hostList ({})

    # 2a. 扫描 ARP 表（onu-probe 每 30s ip-scan 会刷新有效 ARP 条目）
    :foreach a in=[/ip/arp/find where interface=$hotspotBridge and disabled=no and invalid=no] do={
        :local ip [/ip/arp/get $a address]
        :local mac [/ip/arp/get $a mac-address]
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

    # ── 3. 从 /ppp/active 收集在线 PPPoE 客户（绝不读取 /ppp/secret 或任何密码）──
    :local pppoeList ({})
    :foreach p in=[/ppp/active/find] do={
        :local pService [:tostr [/ppp/active/get $p service]]
        :if ($pService = "pppoe") do={
            :local pName [:tostr [/ppp/active/get $p name]]
            :local pAddr [:tostr [/ppp/active/get $p address]]
            :local pCaller [:tostr [/ppp/active/get $p caller-id]]
            :local pUptime [:tostr [/ppp/active/get $p uptime]]
            :if ([:len $pName] > 0) do={
                :set ($pppoeList->[:len $pppoeList]) ({ "name"=$pName; "address"=$pAddr; "callerId"=$pCaller; "uptime"=$pUptime; "service"=$pService })
            }
        }
    }

    :local total [:len $hostList]
    :local pppoeTotal [:len $pppoeList]
    :local headers ("Content-Type: application/json,X-EMS-Secret: " . $emsSecret)

    # ── 4. 合并单包上报（当 ONU 与 PPPoE 数量均在单批上限内时，一次 POST 同时上报）──
    :if ($total <= $batchSize && $pppoeTotal <= $pppoeBatchSize) do={
        :local hostJson ""
        :if ($total > 0) do={
            :for i from=0 to=($total - 1) do={
                :local entry ($hostList->$i)
                :local itemJson ("{\"ip\":\"" . ($entry->"ip") . "\",\"mac\":\"" . ($entry->"mac") . "\",\"interface\":\"" . ($entry->"iface") . "\"}")
                :if ($i > 0) do={
                    :set hostJson ($hostJson . "," . $itemJson)
                } else={
                    :set hostJson $itemJson
                }
            }
        }

        :local pppoeJson ""
        :if ($pppoeTotal > 0) do={
            :for j from=0 to=($pppoeTotal - 1) do={
                :local pEntry ($pppoeList->$j)
                :local pJson ("{\"name\":\"" . ($pEntry->"name") . "\",\"address\":\"" . ($pEntry->"address") . "\",\"caller-id\":\"" . ($pEntry->"callerId") . "\",\"uptime\":\"" . ($pEntry->"uptime") . "\",\"service\":\"" . ($pEntry->"service") . "\"}")
                :if ($j > 0) do={
                    :set pppoeJson ($pppoeJson . "," . $pJson)
                } else={
                    :set pppoeJson $pJson
                }
            }
        }

        :local payload ("{\"region\":\"" . $regionName . "\",\"source\":\"mikrotik-ros7\",\"full_snapshot\":true,\"pppoe_full_snapshot\":true,\"hosts\":[" . $hostJson . "],\"pppoe\":[" . $pppoeJson . "]}")

        :do {
            /tool/fetch url=$emsUrl http-method=post http-header-field=$headers http-data=$payload output=none check-certificate=no
            :log info ("[xnet-ems-discovery] region=" . $regionName . " sent onu=" . $total . " pppoe=" . $pppoeTotal)
        } on-error={
            :log warning ("[xnet-ems-discovery] region=" . $regionName . " HTTP POST failed to " . $emsUrl)
        }
        :return ""
    }

    # ── 5. 大规模区域分批上报（先发 ONU hosts 批次，再发 PPPoE 批次）──────────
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

        :local isFull "false"
        :if ($batchNum = 1 && $idx >= $total) do={
            :set isFull "true"
        }

        :local payload ("{\"region\":\"" . $regionName . "\",\"source\":\"mikrotik-ros7\",\"full_snapshot\":" . $isFull . ",\"hosts\":[" . $jsonItems . "]}")

        :do {
            /tool/fetch url=$emsUrl http-method=post http-header-field=$headers http-data=$payload output=none check-certificate=no
            :log info ("[xnet-ems-discovery] region=" . $regionName . " onu-batch=" . $batchNum . " sent=" . $countInBatch)
        } on-error={
            :log warning ("[xnet-ems-discovery] region=" . $regionName . " onu-batch=" . $batchNum . " HTTP POST failed to " . $emsUrl)
        }
    }

    :if ($pppoeTotal = 0) do={
        :local emptyPppoePayload ("{\"region\":\"" . $regionName . "\",\"source\":\"mikrotik-ros7\",\"full_snapshot\":false,\"pppoe_full_snapshot\":true,\"hosts\":[],\"pppoe\":[]}")
        :do {
            /tool/fetch url=$emsUrl http-method=post http-header-field=$headers http-data=$emptyPppoePayload output=none check-certificate=no
            :log info ("[xnet-ems-discovery] region=" . $regionName . " pppoe=0 snapshot sent")
        } on-error={
            :log warning ("[xnet-ems-discovery] region=" . $regionName . " pppoe=0 HTTP POST failed to " . $emsUrl)
        }
    } else={
        :local pIdx 0
        :local pBatchNum 0
        :while ($pIdx < $pppoeTotal) do={
            :set pBatchNum ($pBatchNum + 1)
            :local pItems ""
            :local pCount 0

            :while ($pIdx < $pppoeTotal && $pCount < $pppoeBatchSize) do={
                :local pEntry ($pppoeList->$pIdx)
                :local pJson ("{\"name\":\"" . ($pEntry->"name") . "\",\"address\":\"" . ($pEntry->"address") . "\",\"caller-id\":\"" . ($pEntry->"callerId") . "\",\"uptime\":\"" . ($pEntry->"uptime") . "\",\"service\":\"" . ($pEntry->"service") . "\"}")
                :if ($pCount > 0) do={
                    :set pItems ($pItems . "," . $pJson)
                } else={
                    :set pItems $pJson
                }
                :set pIdx ($pIdx + 1)
                :set pCount ($pCount + 1)
            }

            :local isPppoeFull "false"
            :if ($pBatchNum = 1 && $pIdx >= $pppoeTotal) do={
                :set isPppoeFull "true"
            }

            :local pPayload ("{\"region\":\"" . $regionName . "\",\"source\":\"mikrotik-ros7\",\"full_snapshot\":false,\"pppoe_full_snapshot\":" . $isPppoeFull . ",\"hosts\":[],\"pppoe\":[" . $pItems . "]}")

            :do {
                /tool/fetch url=$emsUrl http-method=post http-header-field=$headers http-data=$pPayload output=none check-certificate=no
                :log info ("[xnet-ems-discovery] region=" . $regionName . " pppoe-batch=" . $pBatchNum . " sent=" . $pCount)
            } on-error={
                :log warning ("[xnet-ems-discovery] region=" . $regionName . " pppoe-batch=" . $pBatchNum . " HTTP POST failed to " . $emsUrl)
            }
        }
    }
}

# ── 6. 注册每 5 分钟定时调度任务 ────────────────────────────────────────────
/system/scheduler/remove [find name="xnet-ems-onu-discovery-5m"]
/system/scheduler/add name="xnet-ems-onu-discovery-5m" interval=5m start-time=startup on-event="/system/script/run xnet-ems-onu-discovery" policy=read,test,policy
