<template>
    <div :class="classes">
        <div v-if="!$root.socket.connected && !$root.socket.firstConnect" class="lost-connection">
            <div class="container-fluid">
                {{ $root.connectionErrorMsg }}
                <div v-if="$root.showReverseProxyGuide">
                    {{ $t("Using a Reverse Proxy?") }}
                    <a href="https://github.com/Jasonming-93/xnet-ems-source" target="_blank" rel="noopener noreferrer">
                        {{ $t("Check how to config it for WebSocket") }}
                    </a>
                </div>
            </div>
        </div>

        <!-- Desktop header -->
        <header v-if="!$root.isMobile" class="d-flex flex-wrap justify-content-center py-3 mb-3 border-bottom">
            <router-link
                to="/dashboard"
                class="d-flex align-items-center mb-3 mb-md-0 me-md-auto text-dark text-decoration-none"
            >
                <img class="bi me-2 ms-4" width="40" height="40" src="/icon.svg" alt="X NET EMS" />
                <span class="fs-4 title">X NET EMS</span>
            </router-link>

            <ul class="nav nav-pills">
                <li v-if="$root.loggedIn" class="nav-item me-2">
                    <router-link to="/manage-status-page" class="nav-link">
                        <font-awesome-icon icon="stream" />
                        {{ $t("Status Pages") }}
                    </router-link>
                </li>
                <li v-if="$root.loggedIn" class="nav-item me-2">
                    <router-link to="/dashboard" class="nav-link">
                        <font-awesome-icon icon="tachometer-alt" />
                        {{ $t("Dashboard") }}
                    </router-link>
                </li>
                <li v-if="$root.loggedIn" class="nav-item me-2">
                    <router-link to="/inventory" class="nav-link d-inline-flex align-items-center gap-1">
                        <font-awesome-icon icon="box" />
                        <span>{{ $t('Inventory') }}</span>
                        <span
                            v-if="undeployedBadgeText"
                            class="xnet-nav-badge"
                            :title="$t('xnet_undeployed_banner', { count: undeployedCount })"
                        >
                            {{ undeployedBadgeText }}
                        </span>
                    </router-link>
                </li>
                <li v-if="$root.loggedIn && staleRegions.length > 0" class="nav-item me-2 position-relative">
                    <button
                        type="button"
                        class="nav-link stale-bell-btn position-relative"
                        :title="$t('xnet_stale_region_title')"
                        @click.stop="toggleStaleDetail"
                    >
                        <font-awesome-icon icon="exclamation-triangle" class="text-danger" />
                        <span class="stale-red-dot">{{ staleRegions.length }}</span>
                    </button>
                </li>
                <li v-if="$root.loggedIn" class="nav-item">
                    <div class="dropdown dropdown-profile-pic">
                        <div class="nav-link" data-bs-toggle="dropdown">
                            <div class="profile-pic">{{ $root.usernameFirstChar }}</div>
                            <font-awesome-icon icon="angle-down" />
                        </div>

                        <!-- Header's Dropdown Menu -->
                        <ul class="dropdown-menu">
                            <!-- Username -->
                            <li>
                                <i18n-t
                                    v-if="$root.username != null"
                                    tag="span"
                                    keypath="signedInDisp"
                                    class="dropdown-item-text"
                                >
                                    <strong>{{ $root.username }}</strong>
                                </i18n-t>
                                <span v-if="$root.username == null" class="dropdown-item-text">
                                    {{ $t("signedInDispDisabled") }}
                                </span>
                            </li>

                            <li><hr class="dropdown-divider" /></li>

                            <!-- Functions -->
                            <li>
                                <router-link
                                    to="/settings/general"
                                    class="dropdown-item"
                                    :class="{ active: $route.path.includes('settings') }"
                                >
                                    <font-awesome-icon icon="cog" />
                                    {{ $t("Settings") }}
                                </router-link>
                            </li>

                            <li>
                                <router-link
                                    to="/help"
                                    class="dropdown-item"
                                    :class="{ active: $route.path === '/help' }"
                                >
                                    <font-awesome-icon icon="info-circle" />
                                    {{ $t("Help") }}
                                </router-link>
                            </li>

                            <li v-if="$root.loggedIn && $root.socket.token !== 'autoLogin'">
                                <button class="dropdown-item" @click="$root.logout">
                                    <font-awesome-icon icon="sign-out-alt" />
                                    {{ $t("Logout") }}
                                </button>
                            </li>
                        </ul>
                    </div>
                </li>
            </ul>
        </header>

        <!-- Mobile header -->
        <header v-else class="d-flex flex-wrap align-items-center justify-content-center pt-2 pb-2 mb-3 position-relative">
            <router-link to="/dashboard" class="d-flex align-items-center text-dark text-decoration-none">
                <img class="bi" width="36" height="36" src="/icon.svg" alt="X NET EMS" />
                <span class="fs-4 title ms-2">X NET EMS</span>
            </router-link>
            <button
                v-if="$root.loggedIn && staleRegions.length > 0"
                type="button"
                class="stale-bell-btn stale-bell-mobile position-absolute"
                :title="$t('xnet_stale_region_title')"
                @click.stop="toggleStaleDetail"
            >
                <font-awesome-icon icon="exclamation-triangle" class="text-danger" />
                <span class="stale-red-dot">{{ staleRegions.length }}</span>
            </button>
        </header>

        <!-- One-time Dismissible Stale Region Alert Popup (auto-disappears on recovery) -->
        <div
            v-if="$root.loggedIn && staleRegions.length > 0 && (showStalePopup || showStaleDetail)"
            class="stale-popover-card shadow"
            role="alert"
        >
            <div class="d-flex align-items-center justify-content-between gap-2 mb-1">
                <div class="fw-bold small text-danger d-flex align-items-center gap-1">
                    <font-awesome-icon icon="exclamation-triangle" />
                    <span>{{ $t("xnet_stale_region_title") }} ({{ staleRegions.length }})</span>
                </div>
                <button
                    type="button"
                    class="btn-close btn-close-sm"
                    :aria-label="$t('Close')"
                    @click="dismissStaleAlert"
                ></button>
            </div>
            <div class="small text-muted mb-2">
                {{ $t("xnet_stale_region_desc", { minutes: staleThresholdMinutes }) }}
            </div>
            <div class="d-flex flex-wrap gap-1">
                <router-link
                    v-for="item in staleRegions"
                    :key="item.region"
                    :to="{ path: '/inventory', query: { region: item.region } }"
                    class="badge bg-danger text-white text-decoration-none stale-item-pill"
                    @click="dismissStaleAlert"
                >
                    <font-awesome-icon icon="clock" class="me-1" />
                    {{ $t("xnet_stale_region_item", { region: item.region, minutes: item.staleMinutes, count: item.deviceCount }) }}
                </router-link>
            </div>
        </div>

        <main>
            <router-view v-if="$root.loggedIn" />
            <Login v-if="!$root.loggedIn && $root.allowLoginDialog" />
        </main>

        <!-- Mobile Only -->
        <div v-if="$root.isMobile" style="width: 100%; height: calc(64px + env(safe-area-inset-bottom))" />
        <nav v-if="$root.isMobile && $root.loggedIn" class="bottom-nav" aria-label="Mobile Navigation">
            <router-link to="/dashboard" class="nav-link">
                <div class="bottom-nav-icon"><font-awesome-icon icon="tachometer-alt" /></div>
                <span class="bottom-nav-label">{{ $t("Home") }}</span>
            </router-link>

            <router-link to="/list" class="nav-link">
                <div class="bottom-nav-icon"><font-awesome-icon icon="list" /></div>
                <span class="bottom-nav-label">{{ $t("List") }}</span>
            </router-link>

            <router-link to="/inventory" class="nav-link">
                <div class="bottom-nav-icon">
                    <font-awesome-icon icon="box" />
                    <span
                        v-if="undeployedBadgeText"
                        class="xnet-nav-badge xnet-nav-badge-mobile"
                        :title="$t('xnet_undeployed_banner', { count: undeployedCount })"
                    >
                        {{ undeployedBadgeText }}
                    </span>
                </div>
                <span class="bottom-nav-label">{{ $t('Inventory') }}</span>
            </router-link>

            <router-link to="/add" class="nav-link">
                <div class="bottom-nav-icon"><font-awesome-icon icon="plus" /></div>
                <span class="bottom-nav-label">{{ $t("Add") }}</span>
            </router-link>

            <router-link to="/settings" class="nav-link" :class="{ active: $route.path.startsWith('/settings') }">
                <div class="bottom-nav-icon"><font-awesome-icon icon="cog" /></div>
                <span class="bottom-nav-label">{{ $t("Settings") }}</span>
            </router-link>
        </nav>

        <button
            v-if="numActiveToasts != 0"
            type="button"
            class="btn btn-normal clear-all-toast-btn"
            @click="clearToasts"
        >
            <font-awesome-icon icon="times" />
        </button>
    </div>
</template>

<script>
import Login from "../components/Login.vue";
import compareVersions from "compare-versions";
import { useToast } from "vue-toastification";
const toast = useToast();

export default {
    components: {
        Login,
    },

    data() {
        return {
            toastContainer: null,
            numActiveToasts: 0,
            toastContainerObserver: null,
            showStalePopup: false,
            showStaleDetail: false,
            dismissedStaleSig: (typeof sessionStorage !== "undefined" && sessionStorage.getItem("xnet_dismissed_stale_sig")) || "",
        };
    },

    computed: {
        // Theme or Mobile
        classes() {
            const classes = {};
            classes[this.$root.theme] = true;
            classes["mobile"] = this.$root.isMobile;
            return classes;
        },

        hasNewVersion() {
            if (this.$root.info.latestVersion && this.$root.info.version) {
                return compareVersions(this.$root.info.latestVersion, this.$root.info.version) >= 1;
            } else {
                return false;
            }
        },

        undeployedCount() {
            return Number(this.$root.xnetMonitoringOverview?.undeployedCount || 0);
        },

        undeployedBadgeText() {
            if (this.undeployedCount <= 0) {
                return "";
            }
            return this.undeployedCount > 99 ? "99+" : String(this.undeployedCount);
        },

        staleRegions() {
            return this.$root.xnetMonitoringOverview?.staleRegions || [];
        },

        staleThresholdMinutes() {
            return Number(this.$root.xnetMonitoringOverview?.thresholdMinutes || 11);
        },

        staleOutageSig() {
            if (!this.staleRegions.length) {
                return "";
            }
            return this.staleRegions.map((r) => String(r.region || "").trim().toLowerCase()).sort().join("|");
        },
    },

    watch: {
        staleOutageSig: {
            immediate: true,
            handler(sig) {
                if (!this.$root.xnetMonitoringOverview?.checkedAt) {
                    return;
                }
                if (!sig) {
                    // Auto-clear when all regions recover
                    this.showStalePopup = false;
                    this.showStaleDetail = false;
                    this.dismissedStaleSig = "";
                    try {
                        sessionStorage.removeItem("xnet_dismissed_stale_sig");
                    } catch { /* ignore */ }
                    return;
                }
                if (sig !== this.dismissedStaleSig) {
                    this.showStalePopup = true;
                }
            },
        },
    },

    mounted() {
        this.toastContainer = document.querySelector(".bottom-right.toast-container");

        // Watch the number of active toasts
        this.toastContainerObserver = new MutationObserver((mutations) => {
            for (const mutation of mutations) {
                if (mutation.type === "childList") {
                    this.numActiveToasts = mutation.target.children.length;
                }
            }
        });

        if (this.toastContainer != null) {
            this.toastContainerObserver.observe(this.toastContainer, { childList: true });
        }
    },

    beforeUnmount() {
        this.toastContainerObserver.disconnect();
    },

    methods: {
        /**
         * Clear all toast notifications.
         * @returns {void}
         */
        clearToasts() {
            toast.clear();
        },

        toggleStaleDetail() {
            if (this.showStalePopup) {
                this.dismissStaleAlert();
                return;
            }
            this.showStaleDetail = !this.showStaleDetail;
        },

        dismissStaleAlert() {
            this.showStalePopup = false;
            this.showStaleDetail = false;
            if (this.staleOutageSig) {
                this.dismissedStaleSig = this.staleOutageSig;
                try {
                    sessionStorage.setItem("xnet_dismissed_stale_sig", this.staleOutageSig);
                } catch { /* ignore */ }
            }
        },
    },
};
</script>

<style lang="scss" scoped>
@import "../assets/vars.scss";

.nav-link {
    &:hover {
        background-color: $primary;
        color: #fff;

        .dark & {
            background-color: $primary;
            color: #000;
        }

        &.active {
            background-color: $highlight;
        }
    }

    &.status-page {
        background-color: rgba(255, 255, 255, 0.1);
    }
}

.xnet-nav-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 18px;
    height: 18px;
    padding: 0 5px;
    border-radius: 999px;
    background-color: #f59e0b;
    color: #111827;
    font-size: 11px;
    font-weight: 700;
    line-height: 1;
}

.bottom-nav {
    z-index: 1040;
    position: fixed;
    bottom: 0;
    min-height: calc(60px + env(safe-area-inset-bottom));
    width: 100%;
    left: 0;
    right: 0;
    background-color: #fff;
    border-top: 1px solid rgba(0, 0, 0, 0.08);
    box-shadow:
        0 -4px 16px rgba(0, 0, 0, 0.06);
    display: flex;
    align-items: stretch;
    justify-content: space-around;
    padding: 0 4px env(safe-area-inset-bottom);

    a {
        flex: 1 1 0;
        min-width: 0;
        min-height: 56px;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 2px;
        padding: 6px 2px;
        font-size: 11.5px;
        line-height: 1.15;
        color: #7c8594;
        text-decoration: none;
        touch-action: manipulation;
        -webkit-tap-highlight-color: transparent;

        &.router-link-exact-active,
        &.active {
            color: $primary;
            font-weight: bold;
        }

        .bottom-nav-icon {
            position: relative;
            font-size: 19px;
            line-height: 1;
            display: inline-flex;
            align-items: center;
            justify-content: center;
        }

        .bottom-nav-label {
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            max-width: 100%;
        }

        .xnet-nav-badge-mobile {
            position: absolute;
            top: -6px;
            right: -14px;
            min-width: 16px;
            height: 16px;
            padding: 0 4px;
            font-size: 10px;
        }
    }
}

main {
    min-height: calc(100vh - 160px);
}

.title {
    font-weight: bold;
}

.nav {
    margin-right: 25px;
}

.lost-connection {
    padding: 5px;
    background-color: crimson;
    color: white;
    position: fixed;
    width: 100%;
    z-index: 99999;
}

// Profile Pic Button with Dropdown
.dropdown-profile-pic {
    user-select: none;

    .nav-link {
        cursor: pointer;
        display: flex;
        gap: 6px;
        align-items: center;
        background-color: rgba(200, 200, 200, 0.2);
        padding: 0.5rem 0.8rem;

        &:hover {
            background-color: rgba(255, 255, 255, 0.2);
        }
    }

    .dropdown-menu {
        transition: all 0.2s;
        padding-left: 0;
        padding-bottom: 0;
        margin-top: 8px !important;
        border-radius: 16px;
        overflow: hidden;

        .dropdown-divider {
            margin: 0;
            border-top: 1px solid rgba(0, 0, 0, 0.4);
            background-color: transparent;
        }

        .dropdown-item-text {
            font-size: 14px;
            padding-bottom: 0.7rem;
        }

        .dropdown-item {
            padding: 0.7rem 1rem;
        }

        .dark & {
            background-color: $dark-bg;
            color: $dark-font-color;
            border-color: $dark-border-color;

            .dropdown-item {
                color: $dark-font-color;

                &.active {
                    color: $dark-font-color2;
                    background-color: $highlight !important;
                }

                &:hover {
                    background-color: $dark-bg2;
                }
            }
        }
    }

    .profile-pic {
        display: flex;
        align-items: center;
        justify-content: center;
        color: white;
        background-color: $primary;
        width: 24px;
        height: 24px;
        margin-right: 5px;
        border-radius: 50rem;
        font-weight: bold;
        font-size: 10px;
    }
}

.dark {
    header {
        background-color: $dark-header-bg;
        border-bottom-color: $dark-header-bg !important;

        span {
            color: #f0f6fc;
        }
    }

    .bottom-nav {
        background-color: $dark-bg;
        border-top-color: $dark-border-color;
    }
}

.clear-all-toast-btn {
    position: fixed;
    right: 1em;
    bottom: 1em;
    font-size: 1.2em;
    padding: 9px 15px;
    min-width: 44px;
    min-height: 44px;
    width: 48px;
    box-shadow: 2px 2px 30px rgba(0, 0, 0, 0.2);
    z-index: 10000;

    .dark & {
        box-shadow: 2px 2px 30px rgba(0, 0, 0, 0.5);
    }
}

@media (max-width: 770px) {
    .clear-all-toast-btn {
        bottom: calc(74px + env(safe-area-inset-bottom));
        right: 12px;
    }
}

.stale-bell-btn {
    border: none;
    background: transparent;
    padding: 6px 10px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 38px;
    min-height: 38px;
    border-radius: 8px;

    &:hover {
        background: rgba(220, 53, 69, 0.12);
    }
}

.stale-bell-mobile {
    right: 12px;
    top: 50%;
    transform: translateY(-50%);
}

.stale-red-dot {
    position: absolute;
    top: 2px;
    right: 2px;
    min-width: 16px;
    height: 16px;
    padding: 0 4px;
    border-radius: 999px;
    background: #dc3545;
    color: #fff;
    font-size: 10px;
    font-weight: 700;
    line-height: 16px;
    text-align: center;
    box-shadow: 0 0 0 2px #fff;

    .dark & {
        box-shadow: 0 0 0 2px $dark-bg2;
    }
}

.stale-popover-card {
    position: fixed;
    top: 66px;
    right: 16px;
    width: min(360px, calc(100vw - 24px));
    padding: 12px 14px;
    border-radius: 10px;
    background: #fff;
    border: 1px solid rgba(220, 53, 69, 0.4);
    z-index: 1055;

    .dark & {
        background: $dark-header-bg;
        border-color: rgba(220, 53, 69, 0.55);
        color: $dark-font-color;
    }
}

.stale-item-pill {
    padding: 5px 9px;
    font-size: 11.5px;
    font-weight: 600;
    border-radius: 999px;
}
</style>
