<template>
    <div class="employees-settings">
        <p v-if="!$root.isAdmin" class="form-text text-muted small my-2">
            <font-awesome-icon icon="lock" class="me-1" />
            {{ $t("employeeAdminOnly") }}
        </p>

        <template v-else>
            <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 my-3">
                <div class="btn-group" role="group">
                    <button
                        type="button"
                        class="btn btn-sm"
                        :class="activeTab === 'accounts' ? 'btn-primary' : 'btn-outline-secondary'"
                        @click="activeTab = 'accounts'"
                    >
                        {{ $t("Account Settings") }} ({{ employees.length }})
                    </button>
                    <button
                        type="button"
                        class="btn btn-sm"
                        :class="activeTab === 'audit' ? 'btn-primary' : 'btn-outline-secondary'"
                        @click="switchToAuditTab"
                    >
                        {{ $t("Operation Audit Log") }}
                    </button>
                </div>

                <button
                    v-if="activeTab === 'accounts'"
                    type="button"
                    class="btn btn-primary btn-sm"
                    @click="openCreateModal"
                >
                    + {{ $t("Add Employee") }}
                </button>
                <button
                    v-else
                    type="button"
                    class="btn btn-outline-secondary btn-sm"
                    :disabled="loadingAudit"
                    :title="$t('Refresh')"
                    :aria-label="$t('Refresh')"
                    @click="loadAuditLogs"
                >
                    <font-awesome-icon :icon="loadingAudit ? 'spinner' : 'sync'" :spin="loadingAudit" />
                </button>
            </div>

            <!-- ── TAB 1: EMPLOYEE ACCOUNTS ── -->
            <div v-if="activeTab === 'accounts'">
                <div v-if="loading && employees.length === 0" class="text-muted py-4 text-center">
                    {{ $t("Loading...") }}
                </div>

                <div v-else-if="employees.length === 0" class="text-muted py-4 text-center">
                    {{ $t("No employee accounts found.") }}
                </div>

                <div v-else class="employee-list">
                    <div
                        v-for="emp in employees"
                        :key="emp.id"
                        class="employee-card p-3 mb-2"
                        :class="{ 'opacity-75': !emp.active }"
                    >
                        <div class="d-flex flex-wrap justify-content-between align-items-start gap-2">
                            <div>
                                <div class="d-flex align-items-center flex-wrap gap-2">
                                    <strong class="fs-6">{{ emp.username }}</strong>
                                    <span class="badge" :class="roleBadgeClass(emp.role)">
                                        {{ roleLabel(emp.role) }}
                                    </span>
                                    <span
                                        class="badge"
                                        :class="emp.active ? 'bg-success' : 'bg-secondary'"
                                    >
                                        {{ emp.active ? $t("Active") : $t("Disabled") }}
                                    </span>
                                    <span
                                        v-if="emp.id === $root.employeeProfile?.id"
                                        class="badge bg-info text-dark"
                                    >
                                        {{ $t("Current Account") }}
                                    </span>
                                </div>

                                <div class="mt-2 small emp-meta-line">
                                    <span>{{ $t("Allowed Regions") }}: </span>
                                    <template v-if="emp.role === 'admin'">
                                        <span class="badge emp-all-region-badge">{{ $t("All Regions") }}</span>
                                    </template>
                                    <template v-else-if="emp.allowedRegions && emp.allowedRegions.length > 0">
                                        <span
                                            v-for="reg in emp.allowedRegions"
                                            :key="reg"
                                            class="badge emp-region-badge me-1 mb-1"
                                        >
                                            {{ reg }}
                                        </span>
                                    </template>
                                    <template v-else>
                                        <span class="text-warning">{{ $t("No regions assigned") }}</span>
                                    </template>
                                </div>

                                <div v-if="emp.role !== 'admin'" class="mt-1 small emp-meta-line">
                                    <span>{{ $t("employeeExtraPermissions") }}: </span>
                                    <template v-if="emp.permissions && emp.permissions.length > 0">
                                        <span
                                            v-for="perm in emp.permissions"
                                            :key="perm"
                                            class="badge emp-perm-badge me-1 mb-1"
                                        >
                                            {{ permissionLabel(perm) }}
                                        </span>
                                    </template>
                                    <template v-else>
                                        <span>{{ $t("employeePermNone") }}</span>
                                    </template>
                                </div>
                            </div>

                            <div class="d-flex flex-wrap gap-1 employee-actions">
                                <button
                                    type="button"
                                    class="btn btn-outline-primary btn-sm"
                                    @click="openEditModal(emp)"
                                >
                                    {{ $t("Edit") }}
                                </button>
                                <button
                                    type="button"
                                    class="btn btn-outline-secondary btn-sm"
                                    @click="openResetPasswordModal(emp)"
                                >
                                    {{ $t("Reset Password") }}
                                </button>
                                <button
                                    v-if="emp.id !== $root.employeeProfile?.id"
                                    type="button"
                                    class="btn btn-sm"
                                    :class="emp.active ? 'btn-outline-warning' : 'btn-outline-success'"
                                    @click="toggleActive(emp)"
                                >
                                    {{ emp.active ? $t("Disable") : $t("Enable") }}
                                </button>
                                <button
                                    v-if="emp.id !== $root.employeeProfile?.id"
                                    type="button"
                                    class="btn btn-outline-danger btn-sm"
                                    @click="confirmDelete(emp)"
                                >
                                    {{ $t("Delete") }}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <!-- ── TAB 2: OPERATION AUDIT LOG ── -->
            <div v-if="activeTab === 'audit'">
                <div class="mb-2 d-flex flex-wrap gap-2">
                    <input
                        v-model="auditFilter"
                        type="text"
                        class="form-control form-control-sm"
                        style="max-width: 300px;"
                        :placeholder="$t('Filter by user, action, or region...')"
                    />
                </div>

                <div v-if="loadingAudit && auditLogs.length === 0" class="text-muted py-4 text-center">
                    {{ $t("Loading...") }}
                </div>
                <div v-else-if="filteredAuditLogs.length === 0" class="text-muted py-4 text-center">
                    {{ $t("No audit records yet.") }}
                </div>
                <div v-else class="table-responsive">
                    <table class="table table-sm table-hover align-middle audit-table">
                        <thead>
                            <tr>
                                <th>{{ $t("Time") }}</th>
                                <th>{{ $t("Operator") }}</th>
                                <th>{{ $t("Action") }}</th>
                                <th>{{ $t("Region") }}</th>
                                <th>{{ $t("Summary") }}</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr v-for="item in filteredAuditLogs" :key="item.id">
                                <td class="text-nowrap small text-muted">{{ formatTime(item.created_at) }}</td>
                                <td class="text-nowrap">
                                    <strong>{{ item.actor_username }}</strong>
                                    <span class="badge ms-1" :class="roleBadgeClass(item.actor_role)">
                                        {{ roleLabel(item.actor_role) }}
                                    </span>
                                </td>
                                <td class="text-nowrap">
                                    <span class="badge audit-action-badge">{{ auditActionLabel(item.action) }}</span>
                                </td>
                                <td class="text-nowrap small">{{ auditRegionLabel(item.region) }}</td>
                                <td class="small">{{ auditSummaryText(item) }}</td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </div>

            <!-- ── CREATE / EDIT EMPLOYEE MODAL ── -->
            <div v-if="showEditModal" class="emp-modal-backdrop" @click.self="showEditModal = false">
                <div class="emp-modal-dialog shadow-box p-4">
                    <h5 class="mb-3">
                        {{ editMode === 'create' ? $t("Add Employee") : $t("Edit Employee") + ': ' + form.username }}
                    </h5>

                    <form @submit.prevent="saveEmployee">
                        <div v-if="editMode === 'create'" class="mb-3">
                            <label class="form-label">{{ $t("Username") }}</label>
                            <input
                                v-model.trim="form.username"
                                type="text"
                                class="form-control"
                                required
                                minlength="2"
                                maxlength="64"
                                autocomplete="off"
                            />
                        </div>

                        <div v-if="editMode === 'create'" class="mb-3">
                            <label class="form-label">{{ $t("Password") }}</label>
                            <input
                                v-model="form.password"
                                type="password"
                                class="form-control"
                                required
                                minlength="6"
                                autocomplete="new-password"
                            />
                            <div class="form-text">{{ $t("At least 6 characters.") }}</div>
                        </div>

                        <div class="mb-3">
                            <label class="form-label">{{ $t("Role") }}</label>
                            <select v-model="form.role" class="form-select">
                                <option value="operator">{{ $t("employeeRoleOperator") }}</option>
                                <option value="viewer">{{ $t("employeeRoleViewer") }}</option>
                                <option value="admin">{{ $t("employeeRoleAdmin") }}</option>
                            </select>
                            <div class="form-text small">
                                <span v-if="form.role === 'admin'">{{ $t("employeeRoleAdminDesc") }}</span>
                                <span v-else-if="form.role === 'operator'">{{ $t("employeeRoleOperatorDesc") }}</span>
                                <span v-else>{{ $t("employeeRoleViewerDesc") }}</span>
                            </div>
                        </div>

                        <div v-if="form.role !== 'admin'" class="mb-3">
                            <label class="form-label">{{ $t("Allowed Regions") }}</label>
                            <div class="region-checkboxes p-2 mb-2">
                                <div v-if="allSelectableRegions.length === 0" class="small text-muted">
                                    {{ $t("No regions discovered yet. Add one below.") }}
                                </div>
                                <label
                                    v-for="reg in allSelectableRegions"
                                    :key="reg"
                                    class="form-check form-check-inline region-option"
                                >
                                    <input
                                        v-model="form.allowedRegions"
                                        class="form-check-input"
                                        type="checkbox"
                                        :value="reg"
                                    />
                                    <span class="form-check-label">{{ reg }}</span>
                                </label>
                            </div>
                            <div class="input-group input-group-sm">
                                <input
                                    v-model.trim="customRegionInput"
                                    type="text"
                                    class="form-control"
                                    :placeholder="$t('Add custom region name...')"
                                    @keydown.enter.prevent="addCustomRegion"
                                />
                                <button
                                    type="button"
                                    class="btn btn-outline-secondary"
                                    @click="addCustomRegion"
                                >
                                    + {{ $t("Add") }}
                                </button>
                            </div>
                        </div>

                        <div v-if="form.role !== 'admin'" class="mb-3">
                            <label class="form-label">{{ $t("employeeExtraPermissions") }}</label>
                            <div class="perm-checkboxes p-2">
                                <div v-if="form.role === 'operator'" class="form-check mb-1">
                                    <input
                                        id="perm-push-url"
                                        v-model="form.permissions"
                                        class="form-check-input"
                                        type="checkbox"
                                        value="push_url"
                                    />
                                    <label class="form-check-label" for="perm-push-url">
                                        {{ $t("employeePermPushUrl") }}
                                    </label>
                                </div>
                                <div class="form-check">
                                    <input
                                        id="perm-offline-defaults"
                                        v-model="form.permissions"
                                        class="form-check-input"
                                        type="checkbox"
                                        value="offline_defaults"
                                    />
                                    <label class="form-check-label" for="perm-offline-defaults">
                                        {{ $t("employeePermOfflineDefaults") }}
                                    </label>
                                </div>
                            </div>
                        </div>

                        <div class="d-flex justify-content-end gap-2 mt-4">
                            <button
                                type="button"
                                class="btn btn-outline-secondary"
                                @click="showEditModal = false"
                            >
                                {{ $t("Cancel") }}
                            </button>
                            <button type="submit" class="btn btn-primary" :disabled="saving">
                                {{ saving ? $t("Saving...") : $t("Save") }}
                            </button>
                        </div>
                    </form>
                </div>
            </div>

            <!-- ── RESET PASSWORD MODAL ── -->
            <div v-if="showResetModal" class="emp-modal-backdrop" @click.self="showResetModal = false">
                <div class="emp-modal-dialog shadow-box p-4">
                    <h5 class="mb-3">{{ $t("Reset Password") }}: {{ resetTarget?.username }}</h5>
                    <form @submit.prevent="submitResetPassword">
                        <div class="mb-3">
                            <label class="form-label">{{ $t("New Password") }}</label>
                            <input
                                v-model="resetPasswordValue"
                                type="password"
                                class="form-control"
                                required
                                minlength="6"
                                autocomplete="new-password"
                            />
                            <div class="form-text">{{ $t("At least 6 characters.") }}</div>
                        </div>
                        <div class="d-flex justify-content-end gap-2 mt-4">
                            <button
                                type="button"
                                class="btn btn-outline-secondary"
                                @click="showResetModal = false"
                            >
                                {{ $t("Cancel") }}
                            </button>
                            <button type="submit" class="btn btn-primary" :disabled="saving">
                                {{ $t("Reset Password") }}
                            </button>
                        </div>
                    </form>
                </div>
            </div>
        </template>
    </div>
</template>

<script>
import { formatAuditAction, formatAuditRegion, formatAuditSummary } from "../../utils/auditLogFormatter.js";

export default {
    data() {
        return {
            activeTab: "accounts",
            loading: false,
            loadingAudit: false,
            saving: false,
            employees: [],
            availableRegions: [],
            auditLogs: [],
            auditFilter: "",
            showEditModal: false,
            editMode: "create",
            form: {
                id: null,
                username: "",
                password: "",
                role: "operator",
                allowedRegions: [],
                permissions: [],
                active: true,
            },
            customRegionInput: "",
            showResetModal: false,
            resetTarget: null,
            resetPasswordValue: "",
        };
    },

    computed: {
        allSelectableRegions() {
            const set = new Set([...(this.availableRegions || []), ...(this.form.allowedRegions || [])]);
            return Array.from(set).filter(Boolean).sort();
        },
        filteredAuditLogs() {
            const q = (this.auditFilter || "").trim().toLowerCase();
            if (!q) return this.auditLogs;
            return this.auditLogs.filter((item) =>
                String(item.actor_username || "").toLowerCase().includes(q) ||
                String(item.action || "").toLowerCase().includes(q) ||
                this.auditActionLabel(item.action).toLowerCase().includes(q) ||
                String(item.region || "").toLowerCase().includes(q) ||
                this.auditRegionLabel(item.region).toLowerCase().includes(q) ||
                String(item.summary || "").toLowerCase().includes(q) ||
                this.auditSummaryText(item).toLowerCase().includes(q)
            );
        },
    },

    mounted() {
        if (this.$root.isAdmin) {
            this.loadEmployees();
        }
    },

    methods: {
        loadEmployees() {
            this.loading = true;
            this.$root.getSocket().emit("listEmployees", (res) => {
                this.loading = false;
                if (res && res.ok) {
                    this.employees = res.data || [];
                    this.availableRegions = res.regions || res.availableRegions || [];
                } else {
                    this.$root.toastError(res?.msg || "Failed to load employees");
                }
            });
        },

        switchToAuditTab() {
            this.activeTab = "audit";
            this.loadAuditLogs();
        },

        loadAuditLogs() {
            this.loadingAudit = true;
            this.$root.getSocket().emit("listEmployeeAuditLogs", { limit: 200 }, (res) => {
                this.loadingAudit = false;
                if (res && res.ok) {
                    this.auditLogs = res.data || [];
                } else {
                    this.$root.toastError(res?.msg || "Failed to load audit logs");
                }
            });
        },

        roleLabel(role) {
            if (role === "admin") return this.$t("employeeRoleAdmin");
            if (role === "viewer") return this.$t("employeeRoleViewer");
            return this.$t("employeeRoleOperator");
        },

        permissionLabel(perm) {
            if (perm === "push_url") return this.$t("employeePermPushUrl");
            if (perm === "offline_defaults") return this.$t("employeePermOfflineDefaults");
            return perm;
        },

        roleBadgeClass(role) {
            if (role === "admin") return "bg-danger";
            if (role === "viewer") return "bg-secondary";
            return "bg-primary";
        },

        auditActionLabel(action) {
            return formatAuditAction(action, this.$t);
        },

        auditRegionLabel(region) {
            return formatAuditRegion(region, this.$t, this.availableRegions);
        },

        auditSummaryText(item) {
            return formatAuditSummary(item, this.$t, this.availableRegions);
        },

        formatTime(val) {
            if (!val) return "-";
            try {
                return new Date(val).toLocaleString();
            } catch {
                return String(val);
            }
        },

        openCreateModal() {
            this.editMode = "create";
            this.form = {
                id: null,
                username: "",
                password: "",
                role: "operator",
                allowedRegions: [],
                permissions: [],
                active: true,
            };
            this.customRegionInput = "";
            this.showEditModal = true;
        },

        openEditModal(emp) {
            this.editMode = "edit";
            this.form = {
                id: emp.id,
                username: emp.username,
                password: "",
                role: emp.role || "operator",
                allowedRegions: Array.isArray(emp.allowedRegions) ? [...emp.allowedRegions] : [],
                permissions: Array.isArray(emp.permissions) ? [...emp.permissions] : [],
                active: Boolean(emp.active),
            };
            this.customRegionInput = "";
            this.showEditModal = true;
        },

        addCustomRegion() {
            const val = (this.customRegionInput || "").trim();
            if (!val) return;
            if (!this.form.allowedRegions.includes(val)) {
                this.form.allowedRegions.push(val);
            }
            if (!this.availableRegions.includes(val)) {
                this.availableRegions.push(val);
            }
            this.customRegionInput = "";
        },

        saveEmployee() {
            this.saving = true;
            const eventName = this.editMode === "create" ? "createEmployee" : "updateEmployee";
            const payload = this.editMode === "create"
                ? {
                    username: this.form.username,
                    password: this.form.password,
                    role: this.form.role,
                    allowedRegions: this.form.role === "admin" ? null : this.form.allowedRegions,
                    permissions: this.form.role === "admin" ? null : this.form.permissions,
                }
                : {
                    id: this.form.id,
                    role: this.form.role,
                    allowedRegions: this.form.role === "admin" ? null : this.form.allowedRegions,
                    permissions: this.form.role === "admin" ? null : this.form.permissions,
                    active: this.form.active,
                };

            this.$root.getSocket().emit(eventName, payload, (res) => {
                this.saving = false;
                if (res && res.ok) {
                    this.$root.toastSuccess(res.msg || "Saved");
                    this.showEditModal = false;
                    this.loadEmployees();
                } else {
                    this.$root.toastError(res?.msg || "Save failed");
                }
            });
        },

        toggleActive(emp) {
            this.$root.getSocket().emit("updateEmployee", {
                id: emp.id,
                active: !emp.active,
            }, (res) => {
                if (res && res.ok) {
                    this.$root.toastSuccess(emp.active ? this.$t("Account disabled") : this.$t("Account enabled"));
                    this.loadEmployees();
                } else {
                    this.$root.toastError(res?.msg || "Operation failed");
                }
            });
        },

        openResetPasswordModal(emp) {
            this.resetTarget = emp;
            this.resetPasswordValue = "";
            this.showResetModal = true;
        },

        submitResetPassword() {
            if (!this.resetTarget) return;
            this.saving = true;
            this.$root.getSocket().emit("resetEmployeePassword", {
                id: this.resetTarget.id,
                newPassword: this.resetPasswordValue,
            }, (res) => {
                this.saving = false;
                if (res && res.ok) {
                    this.$root.toastSuccess(this.$t("Password reset successfully."));
                    this.showResetModal = false;
                    this.resetTarget = null;
                    this.resetPasswordValue = "";
                } else {
                    this.$root.toastError(res?.msg || "Reset failed");
                }
            });
        },

        confirmDelete(emp) {
            if (!window.confirm(this.$t("Delete employee account {0}?", [emp.username]))) {
                return;
            }
            this.$root.getSocket().emit("deleteEmployee", emp.id, (res) => {
                if (res && res.ok) {
                    this.$root.toastSuccess(this.$t("Account deleted."));
                    this.loadEmployees();
                } else {
                    this.$root.toastError(res?.msg || "Delete failed");
                }
            });
        },
    },
};
</script>

<style scoped lang="scss">
@import "../../assets/vars.scss";

.employee-card {
    background: #fff;
    border: 1px solid #e5e7eb;
    border-radius: 10px;
    transition: border-color 0.15s ease;

    .dark & {
        background: $dark-bg;
        border-color: $dark-border-color;
        color: $dark-font-color;
    }
}

.emp-meta-line {
    color: #6c757d;

    .dark & {
        color: $secondary-text;
    }
}

.emp-all-region-badge {
    background: rgba(108, 117, 125, 0.14);
    color: #495057;
    border: 1px solid rgba(108, 117, 125, 0.3);
    font-weight: 500;

    .dark & {
        background: rgba(177, 184, 192, 0.12);
        color: #e6edf3;
        border-color: rgba(177, 184, 192, 0.28);
    }
}

.emp-region-badge {
    background: rgba(92, 221, 139, 0.16);
    color: #146c43;
    border: 1px solid rgba(92, 221, 139, 0.42);
    font-weight: 600;

    .dark & {
        background: rgba(92, 221, 139, 0.14);
        color: $highlight;
        border-color: rgba(92, 221, 139, 0.35);
    }
}

.emp-perm-badge {
    background: rgba(248, 163, 6, 0.16);
    color: #996404;
    border: 1px solid rgba(248, 163, 6, 0.4);
    font-weight: 600;

    .dark & {
        background: rgba(248, 163, 6, 0.15);
        color: #fbbf24;
        border-color: rgba(248, 163, 6, 0.38);
    }
}

.employee-actions .btn {
    min-height: 36px;
}

.region-checkboxes,
.perm-checkboxes {
    border: 1px solid #dee2e6;
    border-radius: 8px;
    background: #f8f9fa;

    .dark & {
        background: $dark-bg;
        border-color: $dark-border-color;
        color: $dark-font-color;
    }
}

.region-checkboxes {
    max-height: 180px;
    overflow-y: auto;
}

.region-option {
    min-height: 34px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-right: 12px;
}

.emp-modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.65);
    z-index: 1060;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
}

.emp-modal-dialog {
    width: 100%;
    max-width: 520px;
    max-height: 90vh;
    overflow-y: auto;
    border-radius: 10px;
    background: #fff;
    border: 1px solid #dee2e6;

    .dark & {
        background: $dark-header-bg;
        border-color: $dark-border-color;
        color: $dark-font-color;
    }
}

.audit-action-badge {
    background: rgba(13, 110, 253, 0.12);
    color: #0d6efd;
    border: 1px solid rgba(13, 110, 253, 0.28);
    font-weight: 500;

    .dark & {
        background: rgba(92, 221, 139, 0.14);
        color: $highlight;
        border-color: rgba(92, 221, 139, 0.32);
    }
}

@media (max-width: 576px) {
    .employee-actions .btn {
        min-height: 44px;
    }
}
</style>
