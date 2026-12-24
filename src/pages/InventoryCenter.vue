<template>
    <div class="inventory-center container-fluid pt-3">

        <!-- ── Page Header ──────────────────────────────────────────────────── -->
        <div class="inv-header d-flex flex-column flex-md-row justify-content-between align-items-stretch align-items-md-center gap-2 mb-3">
            <div>
                <h1 class="h4 mb-0 fw-bold text-nowrap">
                    <font-awesome-icon icon="box" class="me-2 text-primary" />
                    {{ $t('Inventory Center') }}
                </h1>
                <div class="text-muted small mt-1">{{ $t('Pre-configured Monitor Pool — devices staged for deployment') }}</div>
            </div>
            <div class="inv-header-actions d-flex align-items-center gap-2 flex-wrap">
                <button
                    type="button"
                    class="btn btn-sm"
                    :class="discoverySummary.macChanged > 0 ? 'btn-warning text-dark fw-bold' : 'btn-outline-secondary'"
                    @click="showDiscoveryModal = true"
                >
                    <font-awesome-icon icon="search" /> {{ $t('inv_disc_btn') }}
                    <span
                        v-if="discoverySummary.pending > 0"
                        class="badge ms-1"
                        :class="discoverySummary.macChanged > 0 ? 'bg-danger text-white' : 'bg-primary'"
                    >
                        {{ discoverySummary.pending }}
                    </span>
                </button>
                <button
                    v-if="$root.canViewWinbox"
                    id="btn-regional-mikrotik"
                    type="button"
                    class="btn btn-outline-success btn-sm"
                    @click="showMikrotikModal = true"
                >
                    <font-awesome-icon icon="map-marked-alt" /> {{ $t('mikrotik_btn') }}
                </button>
                <button v-if="$root.isAdmin" type="button" class="btn btn-outline-primary btn-sm" @click="showCsvImport = true">
                    <font-awesome-icon icon="upload" /> {{ $t('inv_csv_import_btn') }}
                </button>
                <button v-if="$root.canWrite" id="btn-kml-import" type="button" class="btn btn-outline-primary btn-sm" @click="showKmlImport = true">
                    <font-awesome-icon icon="globe" /> {{ $t('kml_import_btn') }}
                </button>
                <button v-if="$root.canWrite" type="button" class="btn btn-primary btn-sm" @click="openQuickAdd">
                    <font-awesome-icon icon="plus" /> {{ $t('Register Device') }}
                </button>
            </div>
        </div>

        <div class="shadow-box big-padding mb-3">
            <!-- ── Quick Register Panel ─────────────────────────────────────────── -->
        <div v-if="showQuickAdd" class="register-panel mb-3">
            <div class="register-panel-header d-flex justify-content-between align-items-center">
                <span class="fw-bold">📦 {{ $t('Register Device to Inventory') }}</span>
                <button type="button" class="btn-close" @click="closeQuickAdd"></button>
            </div>
            <div class="register-panel-body">
                <!-- Inline success feedback – no toast, no modal -->
                <div v-if="lastAddedName" class="register-feedback mb-3">
                    <font-awesome-icon icon="check-circle" class="me-1 text-success" />
                    <strong>{{ lastAddedName }}</strong> {{ $t('registered. Ready for next device.') }}
                </div>
                <form class="row g-2 align-items-end" @submit.prevent="submitQuickAdd">
                    <!-- Physical Role -->
                    <div class="col-md-3">
                        <label class="form-label form-label-sm mb-1">{{ $t('device_role') }}</label>
                        <select v-model="quickAdd.device_role" class="form-select form-select-sm">
                            <option value="">— {{ $t('none') }} —</option>
                            <optgroup label="ONU">
                                <option value="standard">{{ $t('role_standard') }}</option>
                            </optgroup>
                            <optgroup label="Core & Access">
                                <option value="router">{{ $t('role_router') }}</option>
                                <option value="starlink">{{ $t('role_starlink') }}</option>
                            </optgroup>
                            <optgroup label="Switching">
                                <option value="standard_switch">{{ $t('role_standard_switch') }}</option>
                                <option value="ring_switch">{{ $t('role_ring_switch') }}</option>
                            </optgroup>
                            <optgroup label="Wireless">
                                <option value="bridge_tx">{{ $t('role_bridge_tx') }}</option>
                                <option value="bridge_rx">{{ $t('role_bridge_rx') }}</option>
                            </optgroup>
                            <optgroup label="Power">
                                <option value="power_node">{{ $t('role_power_node') }}</option>
                                <option value="ats_power_node">{{ $t('role_ats_power_node') }}</option>
                                <option value="power_ring">{{ $t('role_power_ring') }}</option>
                            </optgroup>
                        </select>
                    </div>
                    <!-- Monitor Type -->
                    <div class="col-md-3">
                        <label class="form-label form-label-sm mb-1">{{ $t('Monitor Type') }} *</label>
                        <select v-model="quickAdd.monitor_type" class="form-select form-select-sm" required @change="onQuickAddTypeChange">
                            <option value="ping">Ping (ICMP)</option>
                            <option value="http">HTTP / HTTPS</option>
                            <option value="tcp">TCP Port</option>
                            <option value="dns">DNS</option>
                            <option value="snmp">SNMP</option>
                            <option value="push">{{ $t('monitor_type_xnet_report') }}</option>
                            <option value="manual">{{ $t('Manual') }}</option>
                        </select>
                    </div>
                    <!-- Friendly Name (Intranet IP) -->
                    <div class="col-md-3">
                        <label class="form-label form-label-sm mb-1">{{ quickAdd.monitor_type === 'manual' ? $t('Friendly Name') : $t('Intranet IP') }} *</label>
                        <input
ref="inputFriendlyName" v-model="quickAdd.friendly_name"
                            type="text"
                            class="form-control form-control-sm"
                            :placeholder="quickAdd.monitor_type === 'manual' ? $t('Friendly Name') : '172.16.10.3'"
                            required @input="handleIpInput($event, 'quickAdd')" @focus="handleIpFocus($event, 'quickAdd')">
                    </div>
                    <!-- Hostname / URL (Extranet IP) -->
                    <div v-if="quickAdd.monitor_type !== 'manual'" class="col-md-3">
                        <div class="d-flex justify-content-between">
                            <label class="form-label form-label-sm mb-1">{{ $t('Extranet IP') }} *</label>
                        </div>
                        <input
v-model="quickAdd.hostname" type="text"
                            class="form-control form-control-sm" placeholder="http://10.7.0.2:8003" :required="quickAdd.monitor_type !== 'manual'">
                    </div>
                    <!-- MAC Address -->
                    <div v-if="quickAdd.monitor_type !== 'manual'" class="col-md-3">
                        <label class="form-label form-label-sm mb-1">{{ $t('mac_address') }}</label>
                        <input
v-model="quickAdd.mac_address" type="text" class="form-control form-control-sm font-monospace"
                               :placeholder="$t('mac_placeholder')" maxlength="17" @input="formatMac($event, 'quickAdd')">
                    </div>
                    <!-- Group / Partition -->
                    <div class="col-md-3">
                        <label class="form-label form-label-sm mb-1">{{ $t('Region') }}</label>
                        <select v-model="quickAdd.group" class="form-select form-select-sm" @change="onQuickAddGroupChange">
                            <option :value="null">{{ $t('inv_no_region') }}</option>
                            <option v-for="g in availableGroups" :key="g.id" :value="g">{{ g.name }}</option>
                        </select>
                    </div>
                    <!-- Tags -->
                    <div class="col-md-3">
                        <label class="form-label form-label-sm mb-1">{{ $t('Tags') }}</label>
                        <select v-model="quickAdd.tag" class="form-select form-select-sm">
                            <option :value="null">{{ $t('inv_no_tags') }}</option>
                            <option v-for="t in availableTags" :key="t.id" :value="t">{{ t.name }}</option>
                        </select>
                    </div>
                    <!-- Notes / Remarks -->
                    <div class="col-md-6">
                        <label class="form-label form-label-sm mb-1">{{ $t('inv_notes') }}</label>
                        <input
                            v-model="quickAdd.notes"
                            type="text"
                            class="form-control form-control-sm">
                    </div>
                    <!-- Save -->
                    <div class="col-md-3">
                        <button type="submit" class="btn btn-primary btn-sm w-100 fw-bold" :disabled="adding">
                            {{ adding ? '…' : $t('Save') }}
                        </button>
                    </div>
                </form>
            </div>
        </div>

        <!-- ── Toolbar ──────────────────────────────────────────────────────── -->
        <div class="inv-toolbar d-flex flex-column flex-md-row justify-content-between align-items-stretch align-items-md-center mb-2 flex-wrap gap-2">
            <!-- Three-state filter -->
            <div class="btn-group btn-group-sm inv-filter-pills" role="group">
                <input id="f-all" v-model="filterState" type="radio" class="btn-check" value="" autocomplete="off">
                <label class="btn btn-outline-normal" for="f-all">{{ $t('All') }} ({{ countAll }})</label>

                <input id="f-stock" v-model="filterState" type="radio" class="btn-check" value="stock" autocomplete="off">
                <label class="btn btn-outline-normal" for="f-stock">⚪ {{ $t('In Stock') }} ({{ countStock }})</label>

                <input id="f-online" v-model="filterState" type="radio" class="btn-check" value="online" autocomplete="off">
                <label class="btn btn-outline-normal" for="f-online">🟢 {{ $t('Online') }} ({{ countOnline }})</label>

                <input id="f-offline" v-model="filterState" type="radio" class="btn-check" value="offline" autocomplete="off">
                <label class="btn btn-outline-normal" for="f-offline">🔴 {{ $t('Offline') }} ({{ countOffline }})</label>
            </div>

            <!-- Region filter -->
            <div class="region-filter-wrapper">
                <select v-model="filterGroup" class="form-select form-select-sm region-filter-select">
                    <option :value="null">🌏 {{ $t('inv_all_regions') }}</option>
                    <option v-for="g in regionFilterOptions" :key="g.id ?? ('region-' + g.name)" :value="g">📌 {{ g.name }}</option>
                </select>
            </div>

            <!-- Search -->
            <div class="search-wrapper">
                <a v-if="searchQuery !== ''" class="search-icon" @click="clearSearch">
                    <font-awesome-icon icon="times" />
                </a>
                <form @submit.prevent>
                    <input
ref="searchInput" v-model="searchQuery" type="text" class="form-control search-input"
                           :placeholder="$t('Search name, MAC, hostname, type...')" autocomplete="off">
                </form>
            </div>
        </div>
        </div> <!-- End Top shadow-box -->

        <!-- ── Table (Desktop) & Cards (Mobile) ───────────────────────────── -->
        <div class="shadow-box table-shadow-box table-wrapper inv-list-box">
        <div v-if="loading && assets.length === 0" class="text-center py-5 text-muted">
            <div class="spinner-border spinner-border-sm me-2" role="status"></div> {{ $t('Loading inventory...') }}
        </div>
        <div v-else-if="error" class="alert alert-danger py-2 small">{{ error }}</div>
        <template v-else>
        <!-- Region-Grouped Collapsible Inventory List (Both Mobile & Desktop) -->
        <div v-if="groupedFilteredAssets.length === 0" class="text-center py-5 text-muted small">
            {{ $t('No assets matching the criteria.') }}
        </div>

        <div v-else class="inv-region-groups-stack">
            <div
                v-for="rGroup in groupedFilteredAssets"
                :key="'inv-rg-' + rGroup.key"
                class="inv-region-group mb-2"
            >
                <button
                    type="button"
                    class="inv-region-group-header w-100 d-flex align-items-center justify-content-between"
                    @click="toggleRegionGroup(rGroup.key)"
                >
                    <div class="d-flex align-items-center gap-2 min-w-0">
                        <font-awesome-icon
                            :icon="isRegionGroupExpanded(rGroup.key) ? 'angle-down' : 'angle-right'"
                            class="text-muted flex-shrink-0"
                        />
                        <span class="fw-bold text-truncate">{{ rGroup.name }}</span>
                    </div>
                    <div class="d-flex align-items-center gap-2 flex-shrink-0">
                        <span v-if="rGroup.offlineCount > 0" class="badge bg-danger">
                            {{ rGroup.offlineCount }} {{ $t('Down') }}
                        </span>
                        <span class="badge inv-region-count-badge">
                            {{ rGroup.assets.length }}
                        </span>
                    </div>
                </button>

                <div v-show="isRegionGroupExpanded(rGroup.key)" class="inv-region-group-body">
                    <div v-if="rGroup.assets.length === 0" class="text-center py-3 text-muted small">
                        {{ $t('inv_region_empty_devices') }}
                    </div>

                    <template v-else>
                    <!-- Mobile Card List (Default collapsed: IP + Status; click to expand details) -->
                    <div class="d-md-none inv-mobile-cards p-2">
                        <div
                            v-for="asset in rGroup.assets"
                            :key="'card-' + asset.id"
                            class="inv-mobile-card"
                            :class="{
                                'just-deployed-highlight': asset.id === justDeployedId,
                                'is-offline': getStatusDotClass(asset) === 'dot-down',
                            }"
                        >
                            <div
                                class="inv-card-header"
                                role="button"
                                tabindex="0"
                                @click="toggleMobileCard(asset.id)"
                                @keydown.enter.prevent="toggleMobileCard(asset.id)"
                            >
                                <div class="d-flex align-items-center gap-2 min-w-0">
                                    <font-awesome-icon
                                        :icon="isMobileCardExpanded(asset.id) ? 'angle-down' : 'angle-right'"
                                        class="text-muted flex-shrink-0"
                                    />
                                    <span class="status-dot flex-shrink-0" :class="getStatusDotClass(asset)"></span>
                                    <div class="fw-bold text-truncate min-w-0">{{ getFriendlyName(asset) || '—' }}</div>
                                </div>
                                <div class="flex-shrink-0" @click.stop>
                                    <router-link
                                        v-if="asset.lifecycle_state === 'deployed' && asset.current_monitor_id"
                                        :to="`/dashboard/${asset.current_monitor_id}`"
                                        class="badge text-decoration-none"
                                        :class="{
                                            'bg-success': getStatusDotClass(asset) === 'dot-up',
                                            'bg-danger': getStatusDotClass(asset) === 'dot-down',
                                            'bg-warning text-dark': getStatusDotClass(asset) === 'dot-pending',
                                        }"
                                    >
                                        {{ getStatusDotTitle(asset) }}
                                    </router-link>
                                    <span v-else class="badge bg-secondary">{{ getStatusDotTitle(asset) }}</span>
                                </div>
                            </div>

                            <div v-show="isMobileCardExpanded(asset.id)" class="inv-card-body">
                                <div class="inv-card-meta">
                                    <div v-if="getPhysicalRole(asset)" class="inv-card-row">
                                        <span class="inv-card-label">{{ $t('Role') }}</span>
                                        <span class="small text-truncate">{{ getPhysicalRole(asset) }}</span>
                                    </div>
                                    <div v-if="getAssetRegion(asset)" class="inv-card-row">
                                        <span class="inv-card-label">{{ $t('Region') }}</span>
                                        <span class="region-badge">{{ getAssetRegion(asset) }}</span>
                                    </div>
                                    <div v-if="getDiscoveryLastSeenMeta(asset)" class="inv-card-row">
                                        <span class="inv-card-label">{{ $t('xnet_last_report') }}</span>
                                        <span
                                            class="xnet-seen-pill"
                                            :class="getDiscoveryLastSeenMeta(asset).isAlert ? 'is-alert' : 'is-fresh'"
                                            :title="getDiscoveryLastSeenMeta(asset).raw"
                                        >
                                            <font-awesome-icon icon="clock" class="me-1" />
                                            {{ getDiscoveryLastSeenMeta(asset).label }}
                                        </span>
                                    </div>
                                    <div v-if="asset.mac_address || _parseConfig(asset).pppoe_caller_id" class="inv-card-row">
                                        <span class="inv-card-label">MAC</span>
                                        <span class="font-monospace small">{{ asset.mac_address || _parseConfig(asset).pppoe_caller_id }}</span>
                                    </div>
                                    <div v-if="asset.serial_number" class="inv-card-row">
                                        <span class="inv-card-label">SN</span>
                                        <span class="font-monospace small">{{ asset.serial_number }}</span>
                                    </div>
                                    <div v-if="getHostname(asset)" class="inv-card-row">
                                        <span class="inv-card-label">{{ $t('Extranet IP') }}</span>
                                        <span class="small text-truncate">{{ getHostname(asset).replace(/^https?:\/\//i, '') }}</span>
                                    </div>
                                    <div v-if="getAssetTags(asset).length > 0" class="inv-card-row">
                                        <span class="inv-card-label">{{ $t('Tags') }}</span>
                                        <div class="d-flex flex-wrap gap-1">
                                            <Tag
                                                v-for="tagItem in getAssetTags(asset)"
                                                :key="tagItem.id ?? tagItem.name"
                                                :item="tagItem"
                                                size="sm"
                                            />
                                        </div>
                                    </div>
                                </div>

                                <div v-if="$root.canWrite" class="inv-card-actions">
                                    <button
                                        v-if="['inventory', 'staging'].includes(asset.lifecycle_state)"
                                        type="button"
                                        class="btn btn-success btn-sm fw-bold flex-fill"
                                        @click="deployAsset(asset)"
                                    >
                                        {{ $t('Deploy') }} →
                                    </button>
                                    <button
                                        v-else-if="asset.lifecycle_state === 'deployed' && $root.isAdmin"
                                        type="button"
                                        class="btn btn-outline-secondary btn-sm flex-fill"
                                        @click="unbindAsset(asset)"
                                    >
                                        {{ $t('Unbind') }}
                                    </button>
                                    <button
                                        type="button"
                                        class="btn btn-outline-primary btn-sm"
                                        :title="$t('Edit')"
                                        @click="openEditModal(asset)"
                                    >
                                        <font-awesome-icon icon="edit" /> {{ $t('Edit') }}
                                    </button>
                                    <button
                                        v-if="$root.isAdmin"
                                        type="button"
                                        class="btn btn-outline-danger btn-sm"
                                        :title="$t('Delete')"
                                        @click="confirmDeleteAsset(asset)"
                                    >
                                        <font-awesome-icon icon="trash" />
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- Desktop Table (Generous SN width, Device Status pushed right next to Action) -->
                    <div class="d-none d-md-block table-responsive">
                        <table class="table table-sm table-hover align-middle inv-table mb-0">
                            <thead>
                                <tr>
                                    <th style="width: 24px;"></th>
                                    <th>{{ $t('Intranet IP') }}/{{ $t('Role') }}</th>
                                    <th class="inv-col-host">{{ $t('Extranet IP') }}</th>
                                    <th class="inv-col-mac">MAC</th>
                                    <th class="inv-col-sn">SN</th>
                                    <th>{{ $t('Tags') }}</th>
                                    <th class="inv-col-status text-end">{{ $t('Device Status') }}</th>
                                    <th class="text-end pe-2 inv-col-actions">{{ $t('Action') }}</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr
                                    v-for="asset in rGroup.assets"
                                    :key="asset.id"
                                    :class="{ 'just-deployed-highlight': asset.id === justDeployedId }"
                                >
                                    <!-- Status dot -->
                                    <td class="ps-2">
                                        <span
                                            class="status-dot"
                                            :class="getStatusDotClass(asset)"
                                            :title="getStatusDotTitle(asset)"
                                        ></span>
                                    </td>

                                    <!-- Intranet IP / Physical Role -->
                                    <td class="inv-col-ip">
                                        <div class="fw-bold text-nowrap" style="font-size: 13px;">
                                            {{ getFriendlyName(asset) || '—' }}
                                        </div>
                                        <div class="text-muted small mt-1" style="font-size: 11px;">
                                            {{ getPhysicalRole(asset) || '—' }}
                                            <span v-if="getPppoeMetaLine(asset)" class="ms-1 text-secondary">· {{ getPppoeMetaLine(asset) }}</span>
                                        </div>
                                    </td>

                                    <!-- Hostname / URL -->
                                    <td class="small inv-col-host" :title="getHostname(asset)">
                                        <a
                                            v-if="getHostname(asset)"
                                            :href="getHostname(asset).startsWith('http://') || getHostname(asset).startsWith('https://') ? getHostname(asset) : 'http://' + getHostname(asset)"
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            class="text-info text-decoration-none text-nowrap"
                                        >
                                            {{ getHostname(asset).replace(/^https?:\/\//i, '') }}
                                        </a>
                                        <span v-else>—</span>
                                    </td>

                                    <!-- Name / MAC -->
                                    <td class="text-muted small font-monospace inv-col-mac" :title="asset.mac_address || _parseConfig(asset).pppoe_caller_id || ''">
                                        {{ asset.mac_address || _parseConfig(asset).pppoe_caller_id || '—' }}
                                    </td>

                                    <!-- Serial Number (SN) -->
                                    <td class="text-muted small font-monospace inv-col-sn" :title="asset.serial_number || ''">
                                        {{ asset.serial_number || '—' }}
                                    </td>

                                    <!-- Tags -->
                                    <td>
                                        <div v-if="getAssetTags(asset).length > 0" class="d-flex flex-wrap gap-1">
                                            <Tag
                                                v-for="tagItem in getAssetTags(asset)"
                                                :key="tagItem.id ?? tagItem.name"
                                                :item="tagItem"
                                                size="sm"
                                            />
                                        </div>
                                        <span v-else class="text-muted">—</span>
                                    </td>

                                    <!-- Device Status (pushed right) -->
                                    <td class="inv-col-status text-end">
                                        <div class="d-inline-flex align-items-center justify-content-end gap-1">
                                            <span class="status-dot-sm" :class="getStatusDotClass(asset)"></span>
                                            <template v-if="asset.lifecycle_state === 'deployed' && asset.current_monitor_id">
                                                <router-link
                                                    :to="`/dashboard/${asset.current_monitor_id}`"
                                                    class="text-decoration-none small fw-bold text-nowrap"
                                                    :class="{
                                                        'text-success': getStatusDotClass(asset) === 'dot-up',
                                                        'text-danger': getStatusDotClass(asset) === 'dot-down',
                                                        'text-warning': getStatusDotClass(asset) === 'dot-pending'
                                                    }"
                                                >
                                                    {{ getStatusDotTitle(asset) }}
                                                </router-link>
                                            </template>
                                            <template v-else>
                                                <span class="small text-muted text-nowrap">{{ getStatusDotTitle(asset) }}</span>
                                            </template>
                                        </div>
                                        <div
                                            v-if="getDiscoveryLastSeenMeta(asset)"
                                            class="mt-1"
                                            :title="`${$t('inv_disc_last_seen_tip')}: ${getDiscoveryLastSeenMeta(asset).raw}`"
                                        >
                                            <span
                                                class="xnet-seen-pill"
                                                :class="getDiscoveryLastSeenMeta(asset).isAlert ? 'is-alert' : 'is-fresh'"
                                            >
                                                <font-awesome-icon icon="clock" class="me-1" />{{ getDiscoveryLastSeenMeta(asset).label }}
                                            </span>
                                        </div>
                                    </td>

                                    <!-- Action -->
                                    <td class="text-end pe-2 inv-col-actions">
                                        <div v-if="$root.canWrite" class="d-flex justify-content-end align-items-center gap-1 flex-nowrap">
                                            <!-- Deploy / Unbind -->
                                            <button
                                                v-if="['inventory', 'staging'].includes(asset.lifecycle_state)"
                                                class="btn btn-success btn-sm px-2 fw-bold text-nowrap"
                                                @click="deployAsset(asset)"
                                            >
                                                {{ $t('Deploy') }} →
                                            </button>
                                            <button
                                                v-else-if="asset.lifecycle_state === 'deployed' && $root.isAdmin"
                                                class="btn btn-outline-secondary btn-sm px-2 text-nowrap"
                                                @click="unbindAsset(asset)"
                                            >
                                                {{ $t('Unbind') }}
                                            </button>
                                            <!-- Edit -->
                                            <button
                                                class="btn btn-outline-primary btn-sm px-2"
                                                :title="$t('Edit')"
                                                @click="openEditModal(asset)"
                                            >
                                                <font-awesome-icon icon="edit" />
                                            </button>
                                            <!-- Delete -->
                                            <button
                                                v-if="$root.isAdmin"
                                                class="btn btn-outline-danger btn-sm px-2"
                                                :title="$t('Delete')"
                                                @click="confirmDeleteAsset(asset)"
                                            >
                                                <font-awesome-icon icon="trash" />
                                            </button>
                                        </div>
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                    </template>
                </div>
            </div>
        </div>
        </template>
        </div>
    </div>

    <!-- ── Edit Modal ────────────────────────────────────────────────────── -->
    <div
        v-if="editModal.show"
        class="modal-backdrop-inv"
        role="dialog"
        aria-modal="true"
        @click.self="closeEditModal"
    >
        <div class="modal-box-inv shadow-lg">
            <div class="modal-box-header d-flex justify-content-between align-items-center">
                <span class="fw-bold">✏️ {{ $t('Edit') }} — {{ editModal.data.friendly_name }}</span>
                <button type="button" class="btn-close" @click="closeEditModal"></button>
            </div>
            <div class="modal-box-body">
                <div class="row g-2">
                    <div class="col-md-6">
                        <label class="form-label form-label-sm">{{ $t('Monitor Type') }}</label>
                        <select v-model="editModal.data.monitor_type" class="form-select form-select-sm" @change="onEditTypeChange">
                            <option value="ping">Ping (ICMP)</option>
                            <option value="http">HTTP / HTTPS</option>
                            <option value="tcp">TCP Port</option>
                            <option value="dns">DNS</option>
                            <option value="snmp">SNMP</option>
                            <option value="push">{{ $t('monitor_type_xnet_report') }}</option>
                            <option value="manual">{{ $t('Manual') }}</option>
                        </select>
                    </div>
                    <div class="col-md-6">
                        <label class="form-label form-label-sm">{{ editModal.data.monitor_type === 'manual' ? $t('Friendly Name') : $t('Intranet IP') }} *</label>
                        <input
v-model="editModal.data.friendly_name"
                            type="text"
                            class="form-control form-control-sm"
                            :placeholder="editModal.data.monitor_type === 'manual' ? $t('Friendly Name') : '172.16.10.3'" required @input="handleIpInput($event, 'editModal')" @focus="handleIpFocus($event, 'editModal')">
                    </div>
                    <div v-if="editModal.data.monitor_type !== 'manual'" class="col-md-6">
                        <label class="form-label form-label-sm">{{ $t('Extranet IP') }}</label>
                        <input v-model="editModal.data.hostname" type="text" class="form-control form-control-sm" :placeholder="$t('hostname_placeholder')">
                    </div>
                    <div v-if="editModal.data.monitor_type !== 'manual'" class="col-md-6">
                        <label class="form-label form-label-sm">{{ $t('mac_address') }}</label>
                        <input v-model="editModal.data.mac_address" type="text" class="form-control form-control-sm font-monospace" :placeholder="$t('mac_placeholder')" maxlength="17" @input="formatMac($event, 'editModal')">
                    </div>
                    <div class="col-md-6">
                        <label class="form-label form-label-sm">SN</label>
                        <input v-model="editModal.data.serial_number" type="text" class="form-control form-control-sm font-monospace" placeholder="HWTC12345678" maxlength="128">
                    </div>
                    <div class="col-md-6">
                        <label class="form-label form-label-sm">{{ $t('device_role') }}</label>
                        <select v-model="editModal.data.device_role" class="form-select form-select-sm">
                            <option value="">— {{ $t('none') }} —</option>
                            <optgroup label="ONU">
                                <option value="standard">{{ $t('role_standard') }}</option>
                            </optgroup>
                            <optgroup label="Core & Access">
                                <option value="router">{{ $t('role_router') }}</option>
                                <option value="starlink">{{ $t('role_starlink') }}</option>
                            </optgroup>
                            <optgroup label="Switching">
                                <option value="standard_switch">{{ $t('role_standard_switch') }}</option>
                                <option value="ring_switch">{{ $t('role_ring_switch') }}</option>
                            </optgroup>
                            <optgroup label="Wireless">
                                <option value="bridge_tx">{{ $t('role_bridge_tx') }}</option>
                                <option value="bridge_rx">{{ $t('role_bridge_rx') }}</option>
                            </optgroup>
                            <optgroup label="Power">
                                <option value="power_node">{{ $t('role_power_node') }}</option>
                                <option value="ats_power_node">{{ $t('role_ats_power_node') }}</option>
                                <option value="power_ring">{{ $t('role_power_ring') }}</option>
                            </optgroup>
                        </select>
                    </div>
                    <!-- Region -->
                    <div class="col-md-6">
                        <label class="form-label form-label-sm">{{ $t('Region') }}</label>
                        <select v-model="editModal.data.group" class="form-select form-select-sm" @change="onEditGroupChange">
                            <option :value="null">{{ $t('inv_no_region') }}</option>
                            <option v-for="g in availableGroups" :key="g.id" :value="g">{{ g.name }}</option>
                        </select>
                    </div>
                    <!-- Tag -->
                    <div class="col-md-6">
                        <label class="form-label form-label-sm">{{ $t('Tags') }}</label>
                        <select v-model="editModal.data.tag" class="form-select form-select-sm">
                            <option :value="null">{{ $t('inv_no_tags') }}</option>
                            <option v-for="t in availableTags" :key="t.id" :value="t">{{ t.name }}</option>
                        </select>
                    </div>
                    <!-- Notes / Remarks -->
                    <div class="col-md-12">
                        <label class="form-label form-label-sm">{{ $t('inv_notes') }}</label>
                        <input
                            v-model="editModal.data.notes"
                            type="text"
                            class="form-control form-control-sm">
                    </div>
                    <!-- Geo Coordinates (reuses GeoLocationForm: GPS locate + address search + manual lat/lng) -->
                    <div class="col-md-12 mt-2">
                        <GeoLocationForm v-model="editModal.data" id-prefix="asset-edit-" :compact="true" />
                    </div>
                </div>
            </div>
            <div class="modal-box-footer d-flex justify-content-end gap-2">
                <button class="btn btn-secondary btn-sm" @click="closeEditModal">{{ $t('Cancel') }}</button>
                <button class="btn btn-primary btn-sm" :disabled="editModal.saving" @click="saveEditAsset">
                    {{ editModal.saving ? '…' : $t('Save') }}
                </button>
            </div>
        </div>
    </div>
    <!-- ── CSV Bulk Import Modal ──────────────────────────────────────────── -->
    <InventoryCsvImportModal
        v-if="showCsvImport"
        @close="showCsvImport = false"
        @imported="loadAssets"
    />

    <!-- ── Google Earth KML/KMZ Import Modal ──────────────────────────────── -->
    <InventoryKmlImportModal
        v-if="showKmlImport"
        :region-options="regionFilterOptions"
        @close="showKmlImport = false"
        @imported="loadAssets"
    />

    <!-- ── ONU Auto-Discovery Pending Review Modal ────────────────────────── -->
    <InventoryDiscoveryModal
        v-if="showDiscoveryModal"
        @close="showDiscoveryModal = false"
        @updated="onDiscoveryUpdated"
    />

    <!-- ── Regional MikroTik Root Nodes (Admin-Only) ─────────────────────── -->
    <RegionalMikrotikModal
        v-if="showMikrotikModal"
        :region-options="regionFilterOptions"
        @close="showMikrotikModal = false"
        @updated="loadGroupsAndTags"
    />
</template>

<script>
import Tag from "../components/Tag.vue";
import GeoLocationForm from "../components/GeoLocationForm.vue";
import InventoryCsvImportModal from "../components/InventoryCsvImportModal.vue";
import InventoryKmlImportModal from "../components/InventoryKmlImportModal.vue";
import InventoryDiscoveryModal from "../components/InventoryDiscoveryModal.vue";
import RegionalMikrotikModal from "../components/RegionalMikrotikModal.vue";
import {
    getAssetSortPriority,
    formatRelativeReportTime,
    computeStaleRegionsFromAssets,
    parseReportTimestampMs,
    getRegionStaleThresholdMs,
} from "../utils/monitoringHelpers.js";

export default {
    name: "InventoryCenter",
    components: { Tag, GeoLocationForm, InventoryCsvImportModal, InventoryKmlImportModal, InventoryDiscoveryModal, RegionalMikrotikModal },

    data() {
        return {
            loading: false,
            error: null,
            assets: [],
            expandedMobileCardIds: {},
            expandedRegionGroups: {},

            // Toolbar
            filterState: "",    // "" | "stock" | "online" | "offline"
            filterGroup: null,  // null | { id, name } — region filter
            searchQuery: "",

            // Quick Register
            showQuickAdd: false,
            showCsvImport: false,
            showKmlImport: false,
            showDiscoveryModal: false,
            showMikrotikModal: false,
            discoverySummary: {
                pending: 0,
                macChanged: 0,
            },
            adding: false,
            generatingTestData: false,
            clearingTestData: false,
            lastAddedName: null,
            justDeployedId: null,
            quickAddDeletedPrefix: false,
            editModalDeletedPrefix: false,

            quickAdd: {
                friendly_name: "172.16.10.",
                monitor_type: "http",
                device_role: "",
                hostname: "http://",
                mac_address: "",
                group: null,
                tag: null,
                notes: "",
            },
            availableGroups: [],
            availableTags: [],

            // Edit modal
            editModal: {
                show: false,
                saving: false,
                assetId: null,
                existingConfig: {},
                existingWarehouseLocation: null,
                data: {
                    friendly_name: "",
                    monitor_type: "http",
                    device_role: "",
                    hostname: "http://",
                    mac_address: "",
                    serial_number: "",
                    group: null,
                    tag: null,
                    notes: "",
                    latitude: null,
                    longitude: null,
                },
            },
        };
    },

    computed: {
        filteredAssets() {
            let list = this.assets;

            // ─ Three-state filter ─────────────────────────────────────────
            if (this.filterState === "stock") {
                list = list.filter(a => ["inventory", "staging"].includes(a.lifecycle_state));
            } else if (this.filterState === "online") {
                list = list.filter(a =>
                    a.lifecycle_state === "deployed" &&
                    this.$root.lastHeartbeatList[a.current_monitor_id]?.status === 1
                );
            } else if (this.filterState === "offline") {
                list = list.filter(a =>
                    a.lifecycle_state === "deployed" &&
                    this.$root.lastHeartbeatList[a.current_monitor_id]?.status !== 1
                );
            }

            // ─ Search ─────────────────────────────────────────────────────
            if (this.searchQuery.trim()) {
                const q = this.searchQuery.trim().toLowerCase();
                list = list.filter(a => {
                    const cfg = this._parseConfig(a);
                    return (
                        (a.asset_code || "").toLowerCase().includes(q) ||
                        (a.mac_address || "").toLowerCase().includes(q) ||
                        (cfg.pppoe_caller_id || "").toLowerCase().includes(q) ||
                        (a.serial_number || "").toLowerCase().includes(q) ||
                        (a.device_type || "").toLowerCase().includes(q) ||
                        (this.getAssetRegion(a) || "").toLowerCase().includes(q) ||
                        (cfg.monitor_type || "").toLowerCase().includes(q) ||
                        (cfg.hostname || "").toLowerCase().includes(q)
                    );
                });
            }

            // ─ Region filter ───────────────────────────────────────────────
            if (this.filterGroup) {
                list = list.filter(a => this._matchesRegionFilter(a, this.filterGroup));
            }

            // ─ Offline-first ordering (deployed DOWN -> PENDING -> in-stock -> UP)
            const hbList = this.$root.lastHeartbeatList || {};
            return [...list].sort((a, b) => {
                const pDiff = getAssetSortPriority(a, hbList) - getAssetSortPriority(b, hbList);
                if (pDiff !== 0) {
                    return pDiff;
                }
                return this.getFriendlyName(a).localeCompare(this.getFriendlyName(b));
            });
        },

        staleRegions() {
            const fromAssets = computeStaleRegionsFromAssets(this.assets);
            if (fromAssets.length > 0) {
                return fromAssets;
            }
            return this.$root.xnetMonitoringOverview?.staleRegions || [];
        },

        // Region filter dropdown merges Group Monitors + MikroTik root regions + discovered asset regions
        regionFilterOptions() {
            const options = [...this.availableGroups];
            const seenNames = new Set(options.map(g => (g.name || "").trim().toLowerCase()));
            for (const m of Object.values(this.$root.monitorList || {})) {
                if (!m) continue;
                const isRoot = Boolean(m.isMikrotikRoot || m.device_role === "mikrotik_root" || m.role === "mikrotik_root");
                if (!isRoot) continue;
                const mkRegion = String(m.mikrotikRegion || m.district || "").trim();
                if (mkRegion && !seenNames.has(mkRegion.toLowerCase())) {
                    seenNames.add(mkRegion.toLowerCase());
                    options.push({ id: null, name: mkRegion });
                }
            }
            for (const a of this.assets) {
                const regionName = this.getAssetRegion(a);
                if (regionName && !seenNames.has(regionName.toLowerCase())) {
                    seenNames.add(regionName.toLowerCase());
                    options.push({ id: null, name: regionName });
                }
            }
            return options;
        },

        // Assets grouped by region (default collapsed; includes 0-ONU regions that have a MikroTik root)
        groupedFilteredAssets() {
            const groupsByKey = new Map();
            const ungroupedLabel = this.$t("Uncategorized") || "Uncategorized";

            if (!this.searchQuery.trim() && !this.filterState) {
                const seedRegion = (name) => {
                    const clean = String(name || "").trim();
                    if (!clean) return;
                    if (this.filterGroup && String(this.filterGroup.name || "").trim().toLowerCase() !== clean.toLowerCase()) {
                        return;
                    }
                    const key = clean.toLowerCase();
                    if (!groupsByKey.has(key)) {
                        groupsByKey.set(key, { key, name: clean, assets: [], offlineCount: 0 });
                    }
                };
                for (const m of Object.values(this.$root.monitorList || {})) {
                    if (!m) continue;
                    const isRoot = Boolean(m.isMikrotikRoot || m.device_role === "mikrotik_root" || m.role === "mikrotik_root");
                    if (isRoot) {
                        seedRegion(m.mikrotikRegion || m.district);
                    }
                }
            }

            for (const asset of this.filteredAssets) {
                const rawRegion = this.getAssetRegion(asset);
                const name = rawRegion || ungroupedLabel;
                const key = rawRegion ? rawRegion.toLowerCase() : "__ungrouped__";
                let entry = groupsByKey.get(key);
                if (!entry) {
                    entry = { key, name, assets: [], offlineCount: 0 };
                    groupsByKey.set(key, entry);
                }
                entry.assets.push(asset);
                if (this.getStatusDotClass(asset) === "dot-down") {
                    entry.offlineCount += 1;
                }
            }

            return Array.from(groupsByKey.values()).sort((a, b) => {
                if (a.key === "__ungrouped__") return 1;
                if (b.key === "__ungrouped__") return -1;
                return a.name.localeCompare(b.name);
            });
        },

        // Assets filtered only by region (used for counts)
        regionFilteredAssets() {
            if (!this.filterGroup) {return this.assets;}
            return this.assets.filter(a => this._matchesRegionFilter(a, this.filterGroup));
        },

        countAll() {
            return this.regionFilteredAssets.length;
        },
        countStock() {
            return this.regionFilteredAssets.filter(a => ["inventory", "staging"].includes(a.lifecycle_state)).length;
        },
        countOnline() {
            return this.regionFilteredAssets.filter(a => a.lifecycle_state === "deployed" && this.$root.lastHeartbeatList[a.current_monitor_id]?.status === 1).length;
        },
        countOffline() {
            return this.regionFilteredAssets.filter(a => a.lifecycle_state === "deployed" && this.$root.lastHeartbeatList[a.current_monitor_id]?.status !== 1).length;
        },

    },

    watch: {
        showQuickAdd(newVal) {
            if (newVal) {
                this.lastAddedName = null;
                this.$nextTick(() => {
                    if (this.$refs.inputFriendlyName) {this.$refs.inputFriendlyName.focus();}
                });
            }
        },
        '$root.monitorList': {
            handler(val) {
                this.availableGroups = Object.values(val || {}).filter(m => m.type === 'group');
            },
            immediate: true,
            deep: false,
        },
        'quickAdd.device_role'(newVal) {
            const manualRoles = ['router', 'standard_switch', 'ring_switch', 'power_node', 'ats_power_node', 'starlink'];
            if (manualRoles.includes(newVal)) {
                this.quickAdd.monitor_type = 'manual';
            }
        },
    },

    mounted() {
        this.loadAssets();
        this.loadGroupsAndTags();
        this.loadDiscoverySummary();

        this._onDiscoveryUpdatedPush = () => {
            this.loadDiscoverySummary();
            this.loadAssets({ silent: true });
        };
        this.$root.getSocket().on("inventoryDiscoveryUpdated", this._onDiscoveryUpdatedPush);

        // Apply deep-link query params (?filter=stock|online|offline&region=...)
        if (["stock", "online", "offline"].includes(this.$route.query.filter)) {
            this.filterState = this.$route.query.filter;
        }
        if (this.$route.query.region) {
            this.selectRegionByName(String(this.$route.query.region));
        }

        // Autofocus search only on desktop (prevents mobile keyboard pop-up on load)
        if (!this.$root.isMobile) {
            this.$nextTick(() => {
                if (this.$refs.searchInput) {this.$refs.searchInput.focus();}
            });
        }

        // justDeployed highlight
        if (this.$route.query.justDeployed) {
            this.justDeployedId = parseInt(this.$route.query.justDeployed);
            setTimeout(() => {
                this.justDeployedId = null;
                const q = { ...this.$route.query };
                delete q.justDeployed;
                this.$router.replace({ query: q });
            }, 3000);
        }
    },

    beforeUnmount() {
        if (this._onDiscoveryUpdatedPush) {
            this.$root.getSocket().off("inventoryDiscoveryUpdated", this._onDiscoveryUpdatedPush);
        }
    },

    methods: {
        toggleMobileCard(id) {
            this.expandedMobileCardIds[id] = !this.expandedMobileCardIds[id];
        },
        isMobileCardExpanded(id) {
            return Boolean(this.expandedMobileCardIds[id]);
        },
        toggleRegionGroup(key) {
            this.expandedRegionGroups[key] = !this.isRegionGroupExpanded(key);
        },
        isRegionGroupExpanded(key) {
            if (Object.prototype.hasOwnProperty.call(this.expandedRegionGroups, key)) {
                return Boolean(this.expandedRegionGroups[key]);
            }
            // Auto-expand when user explicitly filtered to a region or entered a search query
            if (this.filterGroup || (this.searchQuery && this.searchQuery.trim().length > 0)) {
                return true;
            }
            return false;
        },
        // ── Data ─────────────────────────────────────────────────────────────
        loadAssets({ silent = false } = {}) {
            if (!silent && this.assets.length === 0) {
                this.loading = true;
            }
            this.error = null;
            this.$root.getSocket().emit("listInventoryAssets", {}, (res) => {
                this.loading = false;
                if (res.ok) {
                    this.assets = res.data || [];
                    this.loadGroupsAndTags();
                } else {
                    this.error = res.msg || this.$t("Failed to load inventory.");
                }
            });
        },
        loadGroupsAndTags() {
            // Groups: derived from monitorList
            this.availableGroups = Object.values(this.$root.monitorList || {}).filter(m => m.type === 'group');
            // Tags: fetch via socket
            this.$root.getSocket().emit("getTags", (res) => {
                if (res.ok) {
                    this.availableTags = res.tags || [];
                }
            });
        },
        loadDiscoverySummary() {
            this.$root.getSocket().emit("listDiscoveredAssets", { status: "pending" }, (res) => {
                if (res && res.ok && res.summary) {
                    this.discoverySummary = {
                        pending: res.summary.pending || 0,
                        macChanged: res.summary.macChanged || 0,
                    };
                }
            });
        },
        onDiscoveryUpdated({ reloadInventory } = {}) {
            this.loadDiscoverySummary();
            if (reloadInventory) {
                this.loadAssets();
            }
        },

        // ── One-Click Test Data Generate / Clear ──────────────────────────────
        generateTestData() {
            if (this.generatingTestData || this.clearingTestData) {return;}
            this.generatingTestData = true;
            this.$root.getSocket().emit("generateTestData", (res) => {
                this.generatingTestData = false;
                if (res && res.ok) {
                    const d = res.data || {};
                    this.loadGroupsAndTags();
                    this.loadAssets();
                    if (this.$root.toastSuccess) {
                        this.$root.toastSuccess(
                            this.$t("inv_test_data_generate_ok", {
                                created: d.createdAssets ?? 0,
                                deployed: d.deployedMonitors ?? 0,
                                skipped: d.skippedCount ?? 0,
                            })
                        );
                    }
                } else {
                    this.$root.toastError((res && res.msg) || "Failed to generate test data");
                }
            });
        },
        clearTestData() {
            if (this.generatingTestData || this.clearingTestData) {return;}
            if (!confirm(this.$t("inv_test_data_clear_confirm"))) {
                return;
            }
            this.clearingTestData = true;
            this.$root.getSocket().emit("clearTestData", (res) => {
                this.clearingTestData = false;
                if (res && res.ok) {
                    const d = res.data || {};
                    this.loadGroupsAndTags();
                    this.loadAssets();
                    if (this.$root.toastSuccess) {
                        this.$root.toastSuccess(
                            this.$t("inv_test_data_clear_ok", {
                                assets: d.deletedAssets ?? 0,
                                monitors: d.deletedMonitors ?? 0,
                            })
                        );
                    }
                } else {
                    this.$root.toastError((res && res.msg) || "Failed to clear test data");
                }
            });
        },

        // ── Quick Register ────────────────────────────────────────────────────
        openQuickAdd() {
            this.showQuickAdd = true;
        },
        closeQuickAdd() {
            this.showQuickAdd = false;
            this.lastAddedName = null;
        },
        onQuickAddTypeChange() {
            if (this.quickAdd.monitor_type === "http" && !this.quickAdd.hostname) {
                this.quickAdd.hostname = "http://";
            }
            if (this.quickAdd.monitor_type !== "manual" && (!this.quickAdd.friendly_name || this.quickAdd.friendly_name === "")) {
                this.quickAdd.friendly_name = "172.16.10.";
            } else if (this.quickAdd.monitor_type === "manual" && this.quickAdd.friendly_name && this.quickAdd.friendly_name.startsWith("172.16.10.")) {
                this.quickAdd.friendly_name = "";
            }
        },
        onEditTypeChange() {
            if (this.editModal.data.monitor_type === "http" && (!this.editModal.data.hostname || this.editModal.data.hostname === "https://")) {
                this.editModal.data.hostname = "http://";
            }
            if (this.editModal.data.monitor_type !== "manual" && (!this.editModal.data.friendly_name || this.editModal.data.friendly_name === "")) {
                this.editModal.data.friendly_name = "172.16.10.";
            } else if (this.editModal.data.monitor_type === "manual" && this.editModal.data.friendly_name && this.editModal.data.friendly_name.startsWith("172.16.10.")) {
                this.editModal.data.friendly_name = "";
            }
        },
        onQuickAddGroupChange() {
            if (this.quickAdd.group) {
                const groupName = this.quickAdd.group.name;
                const matchingTag = this.availableTags.find(t => t.name === groupName);
                if (matchingTag) {
                    this.quickAdd.tag = matchingTag;
                }
            } else {
                this.quickAdd.tag = null;
            }
        },
        onEditGroupChange() {
            if (this.editModal.data.group) {
                const groupName = this.editModal.data.group.name;
                const matchingTag = this.availableTags.find(t => t.name === groupName);
                if (matchingTag) {
                    this.editModal.data.tag = matchingTag;
                }
            } else {
                this.editModal.data.tag = null;
            }
        },
        handleIpInput(event, formName) {
            const form = formName === 'quickAdd' ? this.quickAdd : this.editModal.data;
            if (form.monitor_type === 'manual') {return;}

            let val = event.target.value;

            // If the length is less than the prefix length (10), they deleted part of the prefix!
            if (val.length < 10) {
                if (formName === 'quickAdd') {this.quickAddDeletedPrefix = true;}
                else {this.editModalDeletedPrefix = true;}
                return;
            }

            const deletedPrefix = formName === 'quickAdd' ? this.quickAddDeletedPrefix : this.editModalDeletedPrefix;

            // If they have intentionally deleted the prefix, let them type freely without prefixing
            if (deletedPrefix) {return;}

            if (!val.startsWith("172.16.10.")) {
                if (!val.startsWith("172")) {
                    form.friendly_name = "172.16.10." + val;
                }
            }
        },
        handleIpFocus(event, formName) {
            const form = formName === 'quickAdd' ? this.quickAdd : this.editModal.data;
            if (form.monitor_type === 'manual') {return;}

            let val = event.target.value;
            if (!val || val.trim() === "") {
                form.friendly_name = "172.16.10.";
                if (formName === 'quickAdd') {this.quickAddDeletedPrefix = false;}
                else {this.editModalDeletedPrefix = false;}
            } else if (!val.startsWith("172.16.10.")) {
                // If they focus on a non-172.16.10. IP, disable prefixing so they can edit it freely
                if (formName === 'quickAdd') {this.quickAddDeletedPrefix = true;}
                else {this.editModalDeletedPrefix = true;}
            } else {
                if (formName === 'quickAdd') {this.quickAddDeletedPrefix = false;}
                else {this.editModalDeletedPrefix = false;}
            }
        },
        submitQuickAdd() {
            this.adding = true;
            const payload = {
                // asset_code repurposed as friendly_name for monitor
                asset_code: this.quickAdd.friendly_name,
                // device_type repurposed as device_role (physical role in monitor)
                device_type: this.quickAdd.device_role,
                mac_address: this.quickAdd.monitor_type === 'manual' ? '' : this.quickAdd.mac_address,
                warehouse_location: this.quickAdd.group ? this.quickAdd.group.name : null,
                // monitor_type + hostname stored in custom_json
                custom_json: {
                    monitor_type: this.quickAdd.monitor_type,
                    hostname: this.quickAdd.monitor_type === 'manual' ? '' : this.quickAdd.hostname,
                    group_id: this.quickAdd.group ? this.quickAdd.group.id : null,
                    region: this.quickAdd.group ? this.quickAdd.group.name : null,
                    tag_ids: this.quickAdd.tag ? [this.quickAdd.tag.id] : [],
                    notes: this.quickAdd.notes || "",
                },
                lifecycle_state: "staging",
            };

            this.$root.getSocket().emit("createInventoryAsset", payload, (res) => {
                this.adding = false;
                if (res.ok) {
                    // Inline feedback — no toast, keeps scan rhythm
                    this.lastAddedName = this.quickAdd.friendly_name;

                    // Clear form (keep monitor_type + physical_role as defaults for batch entry)
                    this.quickAdd.friendly_name = this.quickAdd.monitor_type === "manual" ? "" : "172.16.10.";
                    this.quickAdd.hostname = this.quickAdd.monitor_type === "http" ? "http://" : "";
                    this.quickAdd.mac_address = "";
                    this.quickAdd.group = null;
                    this.quickAdd.tag = null;
                    this.quickAdd.notes = "";

                    // Auto-focus back to Friendly Name for next device
                    this.$nextTick(() => {
                        if (this.$refs.inputFriendlyName) {this.$refs.inputFriendlyName.focus();}
                    });

                    this.loadAssets();
                } else {
                    this.$root.toastError(res.msg);
                }
            });
        },

        // ── Deploy → existing Add Monitor lifecycle ───────────────────────────
        deployAsset(asset) {
            // Pass inventoryAssetId; EditMonitor reads the pre-config and applies it.
            // The actual monitor lifecycle (heartbeat/GIS) starts only after monitor save.
            this.$router.push(`/add?inventoryAssetId=${asset.id}`);
        },

        // ── Unbind (only unlinks asset from monitor; monitor and history kept) ──
        unbindAsset(asset) {
            const name = this.getFriendlyName(asset);
            const msg = this.$t('confirmUnbindAsset', { name: name });
            if (confirm(msg)) {
                if (!asset.current_monitor_id) {
                    this.$root.toastError("No monitor linked to this asset.");
                    return;
                }
                this.$root.getSocket().emit("unbindInventoryAsset", { id: asset.id }, (res) => {
                    if (res.ok) {
                        this.$root.toastSuccess && this.$root.toastSuccess("Asset unbound and monitor removed. Asset kept as undeployed.");
                        this.loadAssets();
                    } else {
                        this.$root.toastError(res.msg);
                    }
                });
            }
        },

        // ── Search ────────────────────────────────────────────────────────────
        clearSearch() {
            this.searchQuery = "";
            this.$nextTick(() => {
                if (this.$refs.searchInput) {this.$refs.searchInput.focus();}
            });
        },

        // ── Display Helpers ───────────────────────────────────────────────────
        _parseConfig(asset) {
            try {
                const raw = asset.custom_json;
                if (!raw) {return {};}
                if (typeof raw === "object") {return raw;}
                return JSON.parse(raw);
            } catch { return {}; }
        },
        getFriendlyName(asset) {
            return asset.asset_code || asset.mac_address || `Asset #${asset.id}`;
        },
        getAssetTags(asset) {
            const cfg = this._parseConfig(asset);
            const result = [];
            const seenNames = new Set();

            if (Array.isArray(cfg.tag_ids)) {
                for (const id of cfg.tag_ids) {
                    const matched = this.availableTags.find(t => Number(t.id) === Number(id));
                    if (matched) {
                        const key = String(matched.name || "").trim().toLowerCase();
                        if (!seenNames.has(key)) {
                            seenNames.add(key);
                            result.push(matched);
                        }
                    }
                }
            }

            // Fallback to tags_json names if availableTags hasn't loaded yet
            let rawNames = [];
            try {
                rawNames = typeof asset.tags_json === "string" ? JSON.parse(asset.tags_json) : (asset.tags_json || []);
            } catch {
                rawNames = [];
            }
            if (Array.isArray(rawNames)) {
                for (const name of rawNames) {
                    const trimmed = String(name || "").trim();
                    if (!trimmed) continue;
                    const key = trimmed.toLowerCase();
                    if (seenNames.has(key)) continue;
                    const matched = this.availableTags.find(
                        t => t.name && String(t.name).trim().toLowerCase() === key
                    );
                    seenNames.add(key);
                    result.push(matched || {
                        id: null,
                        name: trimmed,
                        color: trimmed.toUpperCase() === "TEST-DATA"
                            ? "#F59E0B"
                            : (trimmed.toUpperCase() === "PPPOE" ? "#7C3AED" : "#2563EB"),
                    });
                }
            }

            return result;
        },
        getAssetTag(asset) {
            const tags = this.getAssetTags(asset);
            return tags.length > 0 ? tags[0] : null;
        },
        getMonitorType(asset) {
            return this._parseConfig(asset).monitor_type || "http";
        },
        getPhysicalRole(asset) {
            const role = asset.device_type;
            if (!role) {return "";}
            return this.$t("role_" + role);
        },
        getPppoeMetaLine(asset) {
            if (asset.device_type !== "pppoe_customer") {return "";}
            const cfg = this._parseConfig(asset);
            const parts = [];
            if (cfg.pppoe_profile) {parts.push(cfg.pppoe_profile);}
            if (cfg.pppoe_uptime) {parts.push(cfg.pppoe_uptime);}
            return parts.join(" · ");
        },
        getHostname(asset) {
            const cfg = this._parseConfig(asset);
            return cfg.hostname || cfg.last_known_ip || "";
        },
        getAssetRegion(asset) {
            const cfg = this._parseConfig(asset);
            if (cfg.group_id) {
                const group = this.availableGroups.find(g => g.id === cfg.group_id);
                if (group && group.name) {return group.name;}
            }
            const candidates = [asset.warehouse_location, cfg.region, cfg.discovery_region];
            for (const c of candidates) {
                if (c && String(c).trim() && String(c).trim().toLowerCase() !== "default") {
                    return String(c).trim();
                }
            }
            return "";
        },
        _matchesRegionFilter(asset, selected) {
            if (!selected) {return true;}
            const cfg = this._parseConfig(asset);
            if (selected.id != null && cfg.group_id === selected.id) {
                return true;
            }
            const regionName = this.getAssetRegion(asset);
            return Boolean(regionName && selected.name && regionName.toLowerCase() === selected.name.toLowerCase());
        },
        getDiscoveryLastSeen(asset) {
            const ts = this._parseConfig(asset).last_seen_at;
            if (!ts) {return "";}
            return String(ts).replace("T", " ").replace(/\.\d+Z$/, "");
        },
        getAssetStaleThresholdMs(asset) {
            // Respect deployed push monitor's own interval first; fall back to dynamic regional setting
            const mon = asset?.current_monitor_id ? this.$root.monitorList?.[asset.current_monitor_id] : null;
            if (mon && mon.type === "push" && Number(mon.interval) > 0) {
                return Number(mon.interval) * 1000;
            }
            const staleConfig = this.$root.xnetMonitoringOverview?.staleConfig || null;
            return getRegionStaleThresholdMs(this.getAssetRegion(asset), staleConfig);
        },
        getDiscoveryLastSeenMeta(asset) {
            const cfg = this._parseConfig(asset);
            const hb = asset.current_monitor_id ? this.$root.lastHeartbeatList?.[asset.current_monitor_id] : null;
            const rawTs = cfg.last_seen_at || hb?.time || null;
            if (!rawTs) {
                return null;
            }
            const isZh = String(this.$root.language || "zh-CN").toLowerCase().startsWith("zh");
            const thresholdMs = this.getAssetStaleThresholdMs(asset);
            const formatted = formatRelativeReportTime(rawTs, { isZh, thresholdMs });
            if (!formatted) {
                return null;
            }
            const dotClass = this.getStatusDotClass(asset);
            return {
                label: formatted.label,
                raw: String(rawTs).replace("T", " ").replace(/\.\d+Z$/, ""),
                isAlert: formatted.stale || dotClass === "dot-down",
            };
        },
        selectRegionByName(regionName) {
            if (!regionName) {
                this.filterGroup = null;
                return;
            }
            const target = String(regionName).trim().toLowerCase();
            const found = this.regionFilterOptions.find(
                (opt) => opt.name && opt.name.trim().toLowerCase() === target
            );
            this.filterGroup = found || { id: null, name: String(regionName).trim() };
        },
        isDiscoveryOnline(asset) {
            const cfg = this._parseConfig(asset);
            if (!cfg.discovery_online) {
                return false;
            }
            if (cfg.last_seen_at) {
                const lastSeenMs = parseReportTimestampMs(cfg.last_seen_at);
                if (lastSeenMs != null) {
                    const thresholdMs = this.getAssetStaleThresholdMs(asset);
                    if (Date.now() - lastSeenMs > thresholdMs) {
                        return false;
                    }
                }
            }
            return true;
        },

        // ── Status Dots ───────────────────────────────────────────────────────
        getStatusDotClass(asset) {
            if (!["deployed"].includes(asset.lifecycle_state)) {return "dot-stock";}
            const s = this.$root.lastHeartbeatList[asset.current_monitor_id]?.status;
            if (s === 1) {return "dot-up";}
            if (s === 0) {return "dot-down";}
            if (asset.device_type === "pppoe_customer") {
                const cfg = this._parseConfig(asset);
                if (cfg.pppoe_online === true) {return "dot-up";}
                if (cfg.pppoe_online === false) {return "dot-down";}
            }
            return "dot-pending";
        },
        getStatusDotTitle(asset) {
            if (!["deployed"].includes(asset.lifecycle_state)) {return this.$t("In Stock");}
            const s = this.$root.lastHeartbeatList[asset.current_monitor_id]?.status;
            if (s === 1) {return this.$t("Online");}
            if (s === 0) {return this.$t("Offline");}
            if (asset.device_type === "pppoe_customer") {
                const cfg = this._parseConfig(asset);
                if (cfg.pppoe_online === true) {return this.$t("Online");}
                if (cfg.pppoe_online === false) {return this.$t("Offline");}
            }
            return this.$t("Pending");
        },
        getMonitorStatusColor(monitorId) {
            const s = this.$root.lastHeartbeatList[monitorId]?.status;
            if (s === 1) {return "dot-up";}
            if (s === 0) {return "dot-down";}
            return "dot-pending";
        },
        formatMac(event, target) {
            const input = event.target;
            let val = input.value;
            
            // Allow deleting colon by removing the preceding character if backspacing a colon
            // but normally the input event already has the new string without the colon.
            
            let clean = val.replace(/[^a-fA-F0-9]/g, '').toUpperCase();
            let formatted = clean.match(/.{1,2}/g)?.join(':')?.substring(0, 17) || '';
            
            if (target === 'quickAdd') {
                this.quickAdd.mac_address = formatted;
            } else {
                this.editModal.data.mac_address = formatted;
            }
        },

        // ── Edit Modal ──────────────────────────────────────────────────────
        openEditModal(asset) {
            const cfg = this._parseConfig(asset);
            this.editModal.assetId = asset.id;
            this.editModal.existingConfig = { ...cfg };
            this.editModal.existingWarehouseLocation = asset.warehouse_location || null;

            // Find selected group from availableGroups (by group_id, or fallback by region name)
            const regionName = this.getAssetRegion(asset);
            let selectedGroup = cfg.group_id
                ? this.availableGroups.find(g => g.id === cfg.group_id) || null
                : null;
            if (!selectedGroup && regionName) {
                selectedGroup = this.availableGroups.find(
                    g => g.name && g.name.trim().toLowerCase() === regionName.toLowerCase()
                ) || null;
            }

            // Find selected tag from availableTags
            const selectedTag = (cfg.tag_ids && cfg.tag_ids.length > 0)
                ? this.availableTags.find(t => t.id === cfg.tag_ids[0]) || null
                : null;

            this.editModal.data = {
                friendly_name: asset.asset_code || "",
                monitor_type: cfg.monitor_type || "http",
                hostname: cfg.hostname || (cfg.monitor_type === "ping" ? "" : "http://"),
                mac_address: asset.mac_address || cfg.pppoe_caller_id || "",
                serial_number: asset.serial_number || "",
                device_role: asset.device_type || "",
                group: selectedGroup,
                tag: selectedTag,
                notes: cfg.notes || "",
                latitude: asset.latitude ?? null,
                longitude: asset.longitude ?? null,
            };
            this.editModal.saving = false;
            this.editModal.show = true;
        },
        closeEditModal() {
            this.editModal.show = false;
        },
        _normalizeCoordInput(val) {
            if (val === null || val === undefined || val === "") {
                return null;
            }
            const num = Number(val);
            return Number.isFinite(num) ? num : NaN;
        },
        saveEditAsset() {
            if (!this.editModal.data.friendly_name.trim()) {return;}
            const lat = this._normalizeCoordInput(this.editModal.data.latitude);
            const lng = this._normalizeCoordInput(this.editModal.data.longitude);
            if ((lat !== null && (Number.isNaN(lat) || lat < -90 || lat > 90))) {
                this.$root.toastError("Invalid latitude: must be between -90 and 90");
                return;
            }
            if ((lng !== null && (Number.isNaN(lng) || lng < -180 || lng > 180))) {
                this.$root.toastError("Invalid longitude: must be between -180 and 180");
                return;
            }
            if ((lat === null) !== (lng === null)) {
                this.$root.toastError("Please provide both latitude and longitude, or leave both empty.");
                return;
            }
            this.editModal.saving = true;
            const prevCfg = this.editModal.existingConfig || {};
            const resolvedRegion = this.editModal.data.group
                ? this.editModal.data.group.name
                : (this.editModal.existingWarehouseLocation || prevCfg.region || prevCfg.discovery_region || null);
            const preservedTagIds = Array.isArray(prevCfg.tag_ids)
                ? prevCfg.tag_ids.filter((id) => Number(id) !== Number(prevCfg.auto_region_tag_id))
                : [];
            const nextTagIds = this.editModal.data.tag
                ? [...new Set([this.editModal.data.tag.id, ...preservedTagIds])]
                : preservedTagIds;
            const payload = {
                id: this.editModal.assetId,
                asset_code: this.editModal.data.friendly_name.trim(),
                device_type: this.editModal.data.device_role,
                mac_address: this.editModal.data.monitor_type === 'manual' ? '' : this.editModal.data.mac_address,
                serial_number: (this.editModal.data.serial_number || "").trim() || null,
                warehouse_location: resolvedRegion,
                latitude: lat,
                longitude: lng,
                custom_json: {
                    ...prevCfg,
                    monitor_type: this.editModal.data.monitor_type,
                    hostname: this.editModal.data.monitor_type === 'manual' ? '' : this.editModal.data.hostname,
                    ...(this.editModal.data.device_role === 'pppoe_customer'
                        ? {
                            pppoe_caller_id: this.editModal.data.mac_address || null,
                            pppoe_sn: (this.editModal.data.serial_number || "").trim() || null,
                        }
                        : {}),
                    group_id: this.editModal.data.group ? this.editModal.data.group.id : null,
                    region: resolvedRegion,
                    tag_ids: nextTagIds,
                    notes: this.editModal.data.notes || "",
                },
            };
            this.$root.getSocket().emit("updateInventoryAsset", payload, (res) => {
                this.editModal.saving = false;
                if (res.ok) {
                    this.closeEditModal();
                    this.loadAssets();
                } else {
                    this.$root.toastError(res.msg);
                }
            });
        },

        // ── Delete ───────────────────────────────────────────────────────────
        confirmDeleteAsset(asset) {
            const name = this.getFriendlyName(asset);
            const warning = asset.current_monitor_id ? this.$t("confirmDeleteAssetAndMonitor") : "";
            const msg = warning ? `${this.$t('deleteAssetMsg')}\n\n${warning}\n\n${name}` : `${this.$t('deleteAssetMsg')}\n\n${name}`;
            if (confirm(msg)) {
                this.$root.getSocket().emit("deleteInventoryAsset", asset.id, (res) => {
                    if (res.ok) {
                        this.loadAssets();
                    } else {
                        this.$root.toastError(res.msg);
                    }
                });
            }
        },
    },
};
</script>

<style lang="scss" scoped>
@import "../theme/tokens.scss";

/* ── Layout ─────────────────────────────────────────────────────────────── */
.inventory-center {
    max-width: 1400px;
}

/* ── Compact VueMultiselect (matches form-select-sm height) ─────────────── */
:deep(.inv-multiselect-sm) {
    .multiselect__tags {
        min-height: 31px;
        padding: 3px 30px 3px 8px;
        border-radius: 4px;
        font-size: 13px;
    }
    .multiselect__placeholder,
    .multiselect__single,
    .multiselect__input {
        font-size: 13px;
        margin: 0;
        padding: 0;
        line-height: 22px;
    }
    .multiselect__select {
        height: 31px;
    }
    .multiselect__option {
        min-height: 32px;
        padding: 6px 12px;
        font-size: 13px;
    }
    .multiselect__tag {
        font-size: 12px;
        padding: 2px 20px 2px 8px;
        margin-bottom: 2px;
    }
}

/* ── Register Panel ─────────────────────────────────────────────────────── */
.register-panel {
    border: 1px solid rgba(var(--bs-primary-rgb), 0.35);
    border-radius: 8px;
    overflow: hidden;
}
.register-panel-header {
    background: rgba(var(--bs-primary-rgb), 0.08);
    border-bottom: 1px solid rgba(var(--bs-primary-rgb), 0.2);
    padding: 8px 14px;
    font-size: 13px;
}
.register-panel-body {
    padding: 12px 14px 14px;
}
.register-feedback {
    font-size: 13px;
    padding: 6px 10px;
    background: rgba(40, 167, 69, 0.08);
    border: 1px solid rgba(40, 167, 69, 0.25);
    border-radius: 5px;
    color: #198754;
}

/* ── Table ─────────────────────────────────────────────────────────────── */
.inv-table {
    font-size: 13px;
}
.inv-table th {
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.02em;
    color: var(--bs-secondary);
    padding: 6px 5px;
    border-bottom-width: 1px;
    white-space: nowrap;
}
.inv-table td {
    padding: 5px 5px;
    vertical-align: middle;
}
.inv-table tbody tr:hover {
    background: rgba(var(--bs-primary-rgb), 0.04);
}
.region-badge {
    display: inline-block;
    padding: 1px 7px;
    border-radius: 4px;
    font-size: 11.5px;
    font-weight: 500;
    background: rgba(var(--bs-primary-rgb), 0.1);
    color: var(--bs-body-color);
    border: 1px solid rgba(var(--bs-primary-rgb), 0.22);
    white-space: nowrap;

    .dark & {
        background: rgba(92, 221, 139, 0.12);
        border-color: rgba(92, 221, 139, 0.3);
        color: $dark-font-color;
    }
}

/* ── Type Badge ─────────────────────────────────────────────────────────── */
.type-badge {
    display: inline-block;
    padding: 1px 7px;
    border-radius: 3px;
    font-size: 11px;
    font-family: $ems-font-family-mono;
    font-weight: 600;
    text-transform: uppercase;
    background: rgba(var(--bs-dark-rgb), 0.08);
    color: var(--bs-body-color);
    border: 1px solid rgba(var(--bs-dark-rgb), 0.12);
}
.dark .type-badge {
    background: rgba(255,255,255,0.08);
    border-color: rgba(255,255,255,0.12);
}
.type-badge.type-http {
    background: rgba(34, 197, 94, 0.15);
    color: #22c55e;
    border-color: rgba(34, 197, 94, 0.3);
}
.dark .type-badge.type-http {
    background: rgba(34, 197, 94, 0.2);
    color: #4ade80;
    border-color: rgba(34, 197, 94, 0.4);
}
.type-badge.type-ping {
    background: rgba(59, 130, 246, 0.15);
    color: #3b82f6;
    border-color: rgba(59, 130, 246, 0.3);
}
.dark .type-badge.type-ping {
    background: rgba(59, 130, 246, 0.2);
    color: #60a5fa;
    border-color: rgba(59, 130, 246, 0.4);
}
.type-badge.type-tcp {
    background: rgba(236, 72, 153, 0.15);
    color: #ec4899;
    border-color: rgba(236, 72, 153, 0.3);
}
.dark .type-badge.type-tcp {
    background: rgba(236, 72, 153, 0.2);
    color: #f472b6;
    border-color: rgba(236, 72, 153, 0.4);
}
.type-badge.type-dns {
    background: rgba(245, 158, 11, 0.15);
    color: #d97706;
    border-color: rgba(245, 158, 11, 0.3);
}
.dark .type-badge.type-dns {
    background: rgba(245, 158, 11, 0.2);
    color: #fbbf24;
    border-color: rgba(245, 158, 11, 0.4);
}
.type-badge.type-snmp {
    background: rgba(139, 92, 246, 0.15);
    color: #8b5cf6;
    border-color: rgba(139, 92, 246, 0.3);
}
.dark .type-badge.type-snmp {
    background: rgba(139, 92, 246, 0.2);
    color: #a78bfa;
    border-color: rgba(139, 92, 246, 0.4);
}
.type-badge.type-manual {
    background: rgba(107, 114, 128, 0.15);
    color: #6b7280;
    border-color: rgba(107, 114, 128, 0.3);
}
.dark .type-badge.type-manual {
    background: rgba(107, 114, 128, 0.2);
    color: #9ca3af;
    border-color: rgba(107, 114, 128, 0.4);
}

/* ── Status Dots ─────────────────────────────────────────────────────────── */
.status-dot {
    display: inline-block;
    width: 9px;
    height: 9px;
    border-radius: 50%;
}
.status-dot-sm {
    display: inline-block;
    width: 7px;
    height: 7px;
    border-radius: 50%;
}
.dot-up      { background-color: #28a745; box-shadow: 0 0 4px #28a745; }
.dot-down    { background-color: #dc3545; box-shadow: 0 0 4px #dc3545; }
.dot-pending { background-color: #ffc107; }
.dot-stock   { background-color: #adb5bd; }

/* ── Deploy Highlight ───────────────────────────────────────────────────── */
@keyframes highlightFade {
    0%   { background-color: rgba(40, 167, 69, 0.25); }
    100% { background-color: transparent; }
}
.just-deployed-highlight {
    animation: highlightFade 3s ease-out forwards;
}

/* ── Edit Modal ─────────────────────────────────────────────────────────── */
.modal-backdrop-inv {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.55);
    z-index: 1050;
    display: flex;
    align-items: center;
    justify-content: center;
    backdrop-filter: blur(4px);
}
.modal-box-inv {
    background: var(--bs-body-bg, #fff);
    border: 1px solid rgba(var(--bs-border-color-rgb, 0,0,0), 0.15);
    border-radius: 10px;
    width: 640px;
    max-width: 95vw;
    max-height: 90vh;
    display: flex;
    flex-direction: column;
    animation: modalSlideIn 0.18s ease-out;

    .dark & {
        background-color: $dark-bg !important;
        border-color: $dark-border-color !important;
        color: $dark-font-color !important;
    }
}
@keyframes modalSlideIn {
    from { opacity: 0; transform: translateY(-16px); }
    to   { opacity: 1; transform: translateY(0); }
}
.modal-box-header {
    padding: 12px 16px;
    border-bottom: 1px solid rgba(var(--bs-border-color-rgb, 0,0,0), 0.12);
    font-size: 14px;

    .dark & {
        border-bottom-color: $dark-border-color !important;
    }
}
.modal-box-body {
    padding: 16px;
    overflow-y: auto;
}
.modal-box-footer {
    padding: 10px 16px;
    border-top: 1px solid rgba(var(--bs-border-color-rgb, 0,0,0), 0.12);

    .dark & {
        border-top-color: $dark-border-color !important;
    }
}
/* ── Region Filter ───────────────────────────────────────────────────────── */
.region-filter-wrapper {
    display: flex;
    align-items: center;
}
.region-filter-select {
    min-width: 120px;
    max-width: 180px;
    font-size: 13px;
    height: 31px;
    padding-top: 3px;
    padding-bottom: 3px;
    cursor: pointer;
    border-color: rgba(var(--bs-border-color-rgb, 0,0,0), 0.2);

    &:focus {
        border-color: rgba(var(--bs-primary-rgb), 0.6);
        box-shadow: 0 0 0 2px rgba(var(--bs-primary-rgb), 0.15);
    }
}
.search-wrapper {
    display: flex;
    align-items: center;
    position: relative;
    flex: 0 0 auto;
    min-width: 0;
    width: 240px;
    margin-left: auto;
    order: 1;

    form {
        width: 100%;
    }
}
.search-icon {
    position: absolute;
    right: 10px;
    color: #c0c0c0;
    cursor: pointer;
    transition: all ease-in-out 0.1s;
    z-index: 1;

    &:hover {
        opacity: 0.5;
    }
}
.search-input {
    width: 100%;
    padding-right: 30px;
    transition: none !important;

    &:focus {
        border-color: $dark-border-color !important;
        box-shadow: none !important;
    }
}

/* ── Filter Pills Style (Matching Dashboard Filter UI) ──────────────────── */
.btn-outline-normal {
    padding: 4px 12px;
    border: 1px solid #ced4da;
    border-radius: 25px;
    background-color: transparent;
    color: #495057;
    transition: all ease-in-out 0.15s;

    .dark & {
        color: $dark-font-color;
        border: 1px solid $dark-font-color2;
    }

    &:hover {
        background-color: rgba(0, 0, 0, 0.05);
        color: #212529;

        .dark & {
            background-color: rgba(255, 255, 255, 0.05);
            color: white;
        }
    }
}

.btn-check:checked + .btn-outline-normal {
    background-color: $highlight-white;
    border-color: $highlight !important;
    color: #212529 !important;
    font-weight: 600;

    .dark & {
        background-color: $dark-font-color2 !important;
        border-color: $dark-font-color2 !important;
        color: $dark-font-color !important;
    }
}

/* ── Desktop Table Fit (prevent 1440px horizontal clipping) ─────────────── */
.inv-col-ip {
    min-width: 130px;
}
.inv-col-host {
    min-width: 115px;
    max-width: 170px;
}
.inv-col-mac {
    min-width: 140px;
    max-width: 170px;
    white-space: nowrap;
}
.inv-col-sn {
    min-width: 165px;
    max-width: 240px;
    white-space: nowrap;
}
.inv-col-status {
    min-width: 120px;
    padding-left: 16px !important;
    white-space: nowrap;
}
.inv-col-actions {
    white-space: nowrap;
}

.inv-region-group {
    border: 1px solid rgba(128, 128, 128, 0.22);
    border-radius: 10px;
    overflow: hidden;
    background: rgba(128, 128, 128, 0.03);
}
.inv-region-group-header {
    background: transparent;
    border: none;
    padding: 10px 14px;
    min-height: 44px;
    color: inherit;
    cursor: pointer;
    text-align: left;
}
.inv-region-group-body {
    border-top: 1px solid rgba(128, 128, 128, 0.16);
}
.inv-region-count-badge {
    background: rgba(92, 221, 139, 0.16);
    color: #146c43;
    border: 1px solid rgba(92, 221, 139, 0.35);
    .dark & {
        background: rgba(92, 221, 139, 0.14);
        color: #5cdd8b;
        border-color: rgba(92, 221, 139, 0.32);
    }
}

.inv-stale-banner {
    border-radius: 10px;
}

.xnet-stale-region-btn {
    border-radius: 999px;
}

/* ── Prominent Last-Seen Pill ───────────────────────────────────────────── */
.xnet-seen-pill {
    display: inline-flex;
    align-items: center;
    font-size: 11px;
    line-height: 1.25;
    padding: 2px 7px;
    border-radius: 999px;
    font-weight: 600;
    white-space: nowrap;

    &.is-fresh {
        background-color: rgba(40, 167, 69, 0.14);
        color: #15803d;

        .dark & {
            background-color: rgba(92, 221, 139, 0.16);
            color: #86efac;
        }
    }

    &.is-alert {
        background-color: rgba(220, 53, 69, 0.15);
        color: #dc2626;

        .dark & {
            background-color: rgba(220, 53, 69, 0.25);
            color: #fca5a5;
        }
    }
}

/* ── Mobile Inventory Card List & Full-Screen Modal ─────────────────────── */
.inv-mobile-cards {
    display: flex;
    flex-direction: column;
    gap: 10px;
}

.inv-mobile-card {
    border: 1px solid rgba(var(--bs-border-color-rgb, 0, 0, 0), 0.14);
    border-radius: 10px;
    padding: 12px;
    background: var(--bs-body-bg, #fff);

    &.is-offline {
        border-left: 4px solid #dc3545;
    }

    .dark & {
        background-color: $dark-bg2;
        border-color: $dark-border-color;
    }
}

.inv-card-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    padding-bottom: 8px;
    border-bottom: 1px solid rgba(var(--bs-border-color-rgb, 0, 0, 0), 0.08);
    margin-bottom: 8px;
}

.inv-card-meta {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-bottom: 10px;
}

.inv-card-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 13px;
}

.inv-card-label {
    color: var(--bs-secondary);
    font-size: 12px;
    flex-shrink: 0;
}

.inv-card-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    padding-top: 8px;
    border-top: 1px solid rgba(var(--bs-border-color-rgb, 0, 0, 0), 0.08);
}

@media (max-width: 767.98px) {
    .inv-header-actions {
        display: grid !important;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        width: 100%;
    }

    .inv-filter-pills {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        width: 100%;
        gap: 6px;

        .btn-outline-normal {
            border-radius: 10px !important;
            margin-left: 0 !important;
        }
    }

    .region-filter-wrapper,
    .region-filter-select,
    .search-wrapper {
        width: 100% !important;
        max-width: 100% !important;
        margin-left: 0 !important;
        height: auto;
    }

    .modal-backdrop-inv {
        padding: 0;
        align-items: flex-end;
    }

    .modal-box-inv {
        width: 100vw;
        max-width: 100vw;
        height: 100dvh;
        max-height: 100dvh;
        border-radius: 0;
        border: none;
    }

    .modal-box-footer {
        padding: 12px 16px calc(12px + env(safe-area-inset-bottom));

        .btn {
            flex: 1 1 0;
        }
    }
}
</style>
