<template>
    <transition name="slide-fade" appear>
        <div>
            <h1 class="mb-3">{{ pageName }}</h1>
            <form @submit.prevent="submit">
                <div class="shadow-box shadow-box-with-fixed-bottom-bar">
                    <ul class="nav nav-tabs mb-4">
                        <li class="nav-item">
                            <a class="nav-link" :class="{ active: activeTab === 'general' }" @click="activeTab = 'general'" href="javascript:void(0);">
                                <i class="fas fa-info-circle me-1"></i> {{ $t('General') }}
                            </a>
                        </li>
                        <li class="nav-item" v-if="monitor.type !== 'push'">
                            <a class="nav-link" :class="{ active: activeTab === 'advanced' }" @click="activeTab = 'advanced'" href="javascript:void(0);">
                                <i class="fas fa-cogs me-1"></i> {{ $t('Advanced') }}
                            </a>
                        </li>
                    </ul>

                    <div class="row">
                        <div class="col-md-6">
                            <template v-if="activeTab === 'general'">

                            <div class="my-3">
                                <label for="type" class="form-label">{{ $t("Monitor Type") }}</label>
                                <select
                                    id="type"
                                    v-model="monitor.type"
                                    class="form-select"
                                    data-testid="monitor-type-select"
                                >
                                    <!-- Unsorted, since HTTP is commonly used -->
                                    <optgroup :label="$t('General Monitor Type')">
                                        <option value="http">HTTP(s)</option>
                                        <option value="keyword">HTTP(s) - {{ $t("Keyword") }}</option>
                                        <option value="port">TCP Port</option>
                                        <option value="ping">Ping</option>
                                        <option value="dns">DNS</option>
                                        <option value="docker">
                                            {{ $t("Docker Container") }}
                                        </option>
                                        <option
                                            v-if="
                                                ['linux', 'win32'].includes($root.info.runtime.platform) &&
                                                !$root.info.isContainer
                                            "
                                            value="system-service"
                                        >
                                            {{ $t("System Service") }}
                                        </option>
                                        <option value="real-browser">
                                            HTTP(s) - Browser Engine (Chrome/Chromium) (Beta)
                                        </option>
                                    </optgroup>

                                    <optgroup :label="$t('monitorTypeSpecial')">
                                        <option value="group">
                                            {{ $t("Group") }}
                                        </option>
                                    </optgroup>

                                    <optgroup :label="$t('Passive Monitor Type')">
                                        <option value="push">Push</option>
                                        <option value="manual">
                                            {{ $t("Manual") }}
                                        </option>
                                    </optgroup>

                                    <!-- Should sort from A to Z in this category -->
                                    <optgroup :label="$t('Specific Monitor Type')">
                                        <option value="globalping">
                                            {{ $t("Globalping - Access global monitoring probes") }}
                                        </option>
                                        <option value="grpc-keyword">gRPC(s) - {{ $t("Keyword") }}</option>
                                        <option value="json-query">HTTP(s) - {{ $t("Json Query") }}</option>
                                        <option value="kafka-producer">Kafka Producer</option>
                                        <option value="mqtt">MQTT</option>
                                        <option value="rabbitmq">RabbitMQ</option>
                                        <option v-if="!$root.info.isContainer" value="sip-options">
                                            SIP Options Ping
                                        </option>
                                        <option value="smtp">SMTP</option>
                                        <option value="snmp">SNMP</option>
                                        <option v-if="!$root.info.isContainer" value="tailscale-ping">
                                            Tailscale Ping
                                        </option>
                                        <option value="websocket-upgrade">Websocket Upgrade</option>
                                    </optgroup>

                                    <!-- Should sort from A to Z in this category -->
                                    <optgroup :label="$t('monitorTypeDatabase')">
                                        <option value="sqlserver">Microsoft SQL Server</option>
                                        <option value="mongodb">MongoDB</option>
                                        <option value="mysql">MySQL/MariaDB</option>
                                        <option value="oracledb">Oracle Database</option>
                                        <option value="postgres">PostgreSQL</option>
                                        <option value="radius">Radius</option>
                                        <option value="redis">Redis</option>
                                    </optgroup>

                                    <!-- Should sort from A to Z in this category -->
                                    <optgroup :label="$t('monitorTypeGameServer')">
                                        <option value="gamedig">GameDig</option>
                                        <option value="steam">
                                            {{ $t("Steam Game Server") }}
                                        </option>
                                    </optgroup>
                                </select>
                                <i18n-t
                                    v-if="monitor.type === 'rabbitmq'"
                                    keypath="rabbitmqHelpText"
                                    tag="div"
                                    class="form-text"
                                >
                                    <template #rabitmq_documentation>
                                        <a
                                            href="https://www.rabbitmq.com/docs/manage-rabbitmq"
                                            target="_blank"
                                            rel="noopener noreferrer"
                                        >
                                            RabbitMQ documentation
                                        </a>
                                    </template>
                                </i18n-t>
                            </div>

                            <div v-if="monitor.type === 'tailscale-ping'" class="alert alert-warning" role="alert">
                                {{ $t("tailscalePingWarning") }}
                            </div>

                            <div v-if="monitor.type === 'globalping'" class="my-3">
                                <label for="subtype" class="form-label">{{ $t("Monitor Subtype") }}</label>
                                <select
                                    id="subtype"
                                    v-model="monitor.subtype"
                                    class="form-select"
                                    data-testid="monitor-subtype-select"
                                >
                                    <option value="ping">Ping</option>
                                    <option value="http">HTTP(s)</option>
                                    <option value="dns">DNS</option>
                                </select>
                            </div>

                            <div v-if="monitor.type === 'sip-options'" class="alert alert-warning" role="alert">
                                {{ $t("sipsakPingWarning") }}
                            </div>

                            <!-- Friendly Name -->
                            <div class="my-3">
                                <label for="name" class="form-label">{{ ['group', 'manual'].includes(monitor.type) ? $t("Friendly Name") : $t("Intranet IP") }}</label>
                                <input
                                    id="name"
                                    v-model="monitor.name"
                                    type="text"
                                    class="form-control"
                                    data-testid="friendly-name-input"
                                    :placeholder="defaultFriendlyName"
                                />
                            </div>

                            <!-- URL -->
                            <div
                                v-if="
                                    monitor.type === 'websocket-upgrade' ||
                                    monitor.type === 'http' ||
                                    monitor.type === 'keyword' ||
                                    monitor.type === 'json-query' ||
                                    monitor.type === 'real-browser'
                                "
                                class="my-3"
                            >
                                <label for="url" class="form-label">{{ $t("Extranet IP") }}</label>
                                <input
                                    id="url"
                                    v-model="monitor.url"
                                    type="url"
                                    class="form-control"
                                    :pattern="monitor.type !== 'websocket-upgrade' ? 'https?://.+' : 'wss?://.+'"
                                    required
                                    data-testid="url-input"
                                  />
                              </div>

                              <!-- Hostname -->
                              <!-- TCP Port / Ping / DNS / Steam / MQTT / Radius / Tailscale Ping / SNMP / SMTP / SIP Options only -->
                              <div
                                  v-if="
                                      monitor.type === 'port' ||
                                      monitor.type === 'ping' ||
                                      monitor.type === 'dns' ||
                                      monitor.type === 'steam' ||
                                      monitor.type === 'gamedig' ||
                                      monitor.type === 'mqtt' ||
                                      monitor.type === 'radius' ||
                                      monitor.type === 'tailscale-ping' ||
                                      monitor.type === 'smtp' ||
                                      monitor.type === 'snmp' ||
                                      monitor.type === 'sip-options'
                                  "
                                  class="my-3"
                              >
                                  <label for="hostname" class="form-label">{{ $t("Extranet IP") }}</label>
                                <input
                                    id="hostname"
                                    v-model="monitor.hostname"
                                    type="text"
                                    class="form-control"
                                    required
                                    data-testid="hostname-input"
                                />
                                <div v-if="monitor.type === 'mqtt'" class="form-text">
                                    <i18n-t tag="p" keypath="mqttHostnameTip">
                                        <template #hostnameFormat>
                                            <code>[mqtt,ws,wss]://hostname</code>
                                        </template>
                                    </i18n-t>
                                </div>
                            </div>

                            <!-- X-NET 扩展资产信息区域：统一包裹在背景边框内 -->
                            <div v-if="monitor.type !== 'group'" class="xnet-asset-container p-3 my-3">
                                <!-- Link Physical Asset from Inventory (Add mode only, optional) -->
                                <div v-if="isAdd" class="mb-3 pb-3" style="border-bottom: 1px dashed rgba(var(--bs-primary-rgb), 0.2);">
                                    <label class="form-label text-reset d-flex justify-content-between align-items-center w-100" style="font-size: 12px; letter-spacing: 0.04em;">
                                        <span>{{ $t('Link from Inventory') || 'LINK PHYSICAL ASSET (OPTIONAL)' }}</span>
                                        <span v-if="unassignedCount !== null" class="text-secondary">
                                            ({{ $t('inv_unassigned') }}: {{ unassignedCount }})
                                        </span>
                                    </label>
                                    <InventoryPickerPanel
                                        ref="inventoryPicker"
                                        @asset-selected="onInventoryAssetSelected"
                                        @asset-cleared="onInventoryAssetCleared"
                                        @unassigned-count="unassignedCount = $event"
                                    />
                                </div>

                                <PhysicalAssetForm v-model="monitor" />
                                <PPPoEForm v-model="monitor" />
                                <TopologyRelationForm v-model="monitor" :monitorList="$root.monitorList" />

                                <div class="row g-3 mt-1">
                                    <div class="col-12">
                                        <input
                                            id="mac-address"
                                            v-model="monitor.macAddress"
                                            type="text"
                                            class="form-control"
                                            :placeholder="$t('macAddress')"
                                        />
                                    </div>
                                </div>

                                <GeoLocationForm v-model="monitor" />
                            </div>

                            <!-- Manual Status switcher -->
                            <div v-if="monitor.type === 'manual'" class="mb-3">
                                <div class="btn-group w-100 mb-3">
                                    <button class="btn btn-success" @click="monitor.manual_status = 1">
                                        <i class="fas fa-check"></i>
                                        {{ $t("Up") }}
                                    </button>
                                    <button class="btn btn-danger" @click="monitor.manual_status = 0">
                                        <i class="fas fa-times"></i>
                                        {{ $t("Down") }}
                                    </button>
                                </div>
                            </div>

                            <!-- Websocket Subprotocol Docs: https://www.iana.org/assignments/websocket/websocket.xml#subprotocol-name -->
                            <div v-if="monitor.type === 'websocket-upgrade'" class="my-3">
                                <label for="ws_subprotocol" class="form-label">{{ $t("Subprotocol(s)") }}</label>
                                <input
                                    id="ws_subprotocol"
                                    v-model="monitor.wsSubprotocol"
                                    type="text"
                                    class="form-control"
                                    placeholder="mielecloudconnect,soap"
                                />
                                <i18n-t tag="div" class="form-text" keypath="wsSubprotocolDescription">
                                    <template #documentation>
                                        <a
                                            href="https://www.iana.org/assignments/websocket/websocket.xml#subprotocol-name"
                                            target="_blank"
                                            rel="noopener noreferrer"
                                        >
                                            {{ $t("documentationOf", ["IANA"]) }}
                                        </a>
                                    </template>
                                </i18n-t>
                            </div>

                            <!-- gRPC URL -->
                            <div v-if="monitor.type === 'grpc-keyword'" class="my-3">
                                <label for="grpc-url" class="form-label">{{ $t("URL") }}</label>
                                <input
                                    id="grpc-url"
                                    v-model="monitor.grpcUrl"
                                    type="text"
                                    class="form-control"
                                    required
                                />
                            </div>

                            <!-- Push URL (Admin or employee with push_url permission only) -->
                            <div v-if="monitor.type === 'push' && $root.canManagePushUrl" class="my-3">
                                <label for="push-url" class="form-label">{{ $t("PushUrl") }}</label>
                                <CopyableInput id="push-url" v-model="pushURL" type="url" disabled="disabled" />
                                <div class="form-text">
                                    {{ $t("needPushEvery", [monitor.interval]) }}
                                    <br />
                                    {{ $t("pushOptionalParams", ["status, msg, ping"]) }}
                                </div>
                                <button v-if="$root.canWrite" class="btn btn-primary" type="button" @click="resetToken">
                                    {{ $t("Reset Token") }}
                                </button>
                            </div>

                            <!-- Keyword -->
                            <div v-if="monitor.type === 'keyword' || monitor.type === 'grpc-keyword'" class="my-3">
                                <label for="keyword" class="form-label">{{ $t("Keyword") }}</label>
                                <input
                                    id="keyword"
                                    v-model="monitor.keyword"
                                    type="text"
                                    class="form-control"
                                    required
                                />
                                <div class="form-text">
                                    {{ $t("keywordDescription") }}
                                </div>
                            </div>

                            <!-- Invert keyword -->
                            <div
                                v-if="monitor.type === 'keyword' || monitor.type === 'grpc-keyword'"
                                class="my-3 form-check"
                            >
                                <input
                                    id="invert-keyword"
                                    v-model="monitor.invertKeyword"
                                    class="form-check-input"
                                    type="checkbox"
                                />
                                <label class="form-check-label" for="invert-keyword">
                                    {{ $t("Invert Keyword") }}
                                </label>
                                <div class="form-text">
                                    {{ $t("invertKeywordDescription") }}
                                </div>
                            </div>

                            <!-- Remote Browser -->
                            <div v-if="monitor.type === 'real-browser'" class="my-3">
                                <!-- Toggle -->
                                <div class="my-3 form-check">
                                    <input
                                        id="toggle"
                                        v-model="remoteBrowsersToggle"
                                        class="form-check-input"
                                        type="checkbox"
                                    />
                                    <label class="form-check-label" for="toggle">
                                        {{ $t("useRemoteBrowser") }}
                                    </label>
                                    <div class="form-text">
                                        {{ $t("remoteBrowserToggle") }}
                                    </div>
                                </div>

                                <div v-if="remoteBrowsersToggle">
                                    <label for="remote-browser" class="form-label">{{ $t("Remote Browser") }}</label>
                                    <ActionSelect
                                        v-model="monitor.remote_browser"
                                        :options="remoteBrowsersOptions"
                                        icon="plus"
                                        :action="() => $refs.remoteBrowserDialog.show()"
                                    />
                                </div>
                            </div>

                            <!-- Game -->
                            <!-- GameDig only -->
                            <div v-if="monitor.type === 'gamedig'" class="my-3">
                                <label for="game" class="form-label">{{ $t("Game") }}</label>
                                <select id="game" v-model="monitor.game" class="form-select" required>
                                    <option v-for="game in gameList" :key="game.keys[0]" :value="game.keys[0]">
                                        {{ game.pretty }}
                                    </option>
                                </select>
                            </div>

                            <template v-if="monitor.type === 'kafka-producer'">
                                <!-- Kafka Brokers List -->
                                <div class="my-3">
                                    <label for="kafkaProducerBrokers" class="form-label">
                                        {{ $t("Kafka Brokers") }}
                                    </label>
                                    <VueMultiselect
                                        id="kafkaProducerBrokers"
                                        v-model="monitor.kafkaProducerBrokers"
                                        :multiple="true"
                                        :options="[]"
                                        :placeholder="$t('Enter the list of brokers')"
                                        :tag-placeholder="$t('Press Enter to add broker')"
                                        :max-height="500"
                                        :taggable="true"
                                        :show-no-options="false"
                                        :close-on-select="false"
                                        :clear-on-select="false"
                                        :preserve-search="false"
                                        :preselect-first="false"
                                        @tag="addKafkaProducerBroker"
                                    ></VueMultiselect>
                                </div>

                                <!-- Kafka Topic Name -->
                                <div class="my-3">
                                    <label for="kafkaProducerTopic" class="form-label">
                                        {{ $t("Kafka Topic Name") }}
                                    </label>
                                    <input
                                        id="kafkaProducerTopic"
                                        v-model="monitor.kafkaProducerTopic"
                                        type="text"
                                        class="form-control"
                                        required
                                    />
                                </div>

                                <!-- Kafka Producer Message -->
                                <div class="my-3">
                                    <label for="kafkaProducerMessage" class="form-label">
                                        {{ $t("Kafka Producer Message") }}
                                    </label>
                                    <input
                                        id="kafkaProducerMessage"
                                        v-model="monitor.kafkaProducerMessage"
                                        type="text"
                                        class="form-control"
                                        required
                                    />
                                </div>

                                <!-- Kafka SSL -->
                                <div class="my-3 form-check">
                                    <input
                                        id="kafkaProducerSsl"
                                        v-model="monitor.kafkaProducerSsl"
                                        class="form-check-input"
                                        type="checkbox"
                                    />
                                    <label class="form-check-label" for="kafkaProducerSsl">
                                        {{ $t("Enable Kafka SSL") }}
                                    </label>
                                </div>

                                <!-- Kafka SSL -->
                                <div class="my-3 form-check">
                                    <input
                                        id="kafkaProducerAllowAutoTopicCreation"
                                        v-model="monitor.kafkaProducerAllowAutoTopicCreation"
                                        class="form-check-input"
                                        type="checkbox"
                                    />
                                    <label class="form-check-label" for="kafkaProducerAllowAutoTopicCreation">
                                        {{ $t("Enable Kafka Producer Auto Topic Creation") }}
                                    </label>
                                </div>
                            </template>

                            <!-- RabbitMQ / MQTT / Kafka extracted to component -->
                            <EditMonitorMessageQueueOptions v-model="monitor" />

                            <!-- Globalping extracted to component -->
                            <EditMonitorGlobalpingOptions v-model="monitor" />

                            <!-- Port -->
                            <!-- For TCP Port / Steam / MQTT / Radius Type / SNMP / SIP Options -->
                            <div
                                v-if="
                                    monitor.type === 'port' ||
                                    monitor.type === 'steam' ||
                                    monitor.type === 'gamedig' ||
                                    monitor.type === 'mqtt' ||
                                    monitor.type === 'radius' ||
                                    monitor.type === 'smtp' ||
                                    monitor.type === 'snmp' ||
                                    monitor.type === 'sip-options' ||
                                    (monitor.type === 'globalping' &&
                                        monitor.subtype === 'ping' &&
                                        monitor.protocol === 'TCP')
                                "
                                class="my-3"
                            >
                                <label for="port" class="form-label">{{ $t("Port") }}</label>
                                <input
                                    id="port"
                                    v-model="monitor.port"
                                    type="number"
                                    class="form-control"
                                    required
                                    min="0"
                                    max="65535"
                                    step="1"
                                />
                            </div>

                            <!-- SNMP Monitor Type -->
                            <div v-if="monitor.type === 'snmp'" class="my-3">
                                <label for="snmp_community_string" class="form-label">
                                    {{ $t("Community String") }}
                                </label>
                                <!-- TODO: Rename monitor.radiusPassword to monitor.password for general use -->
                                <HiddenInput
                                    id="snmp_community_string"
                                    v-model="monitor.radiusPassword"
                                    autocomplete="false"
                                    required="true"
                                    placeholder="public"
                                ></HiddenInput>

                                <div class="form-text">{{ $t("snmpCommunityStringHelptext") }}</div>
                            </div>

                            <div v-if="monitor.type === 'snmp'" class="my-3">
                                <label for="snmp_oid" class="form-label">{{ $t("OID (Object Identifier)") }}</label>
                                <input
                                    id="snmp_oid"
                                    v-model="monitor.snmpOid"
                                    :title="
                                        $t('Please enter a valid OID.') +
                                        ' ' +
                                        $t('Example:', ['1.3.6.1.4.1.9.6.1.101'])
                                    "
                                    type="text"
                                    class="form-control"
                                    pattern="^([0-2])((\.0)|(\.[1-9][0-9]*))*$"
                                    placeholder="1.3.6.1.4.1.9.6.1.101"
                                    required
                                />
                                <div class="form-text">{{ $t("snmpOIDHelptext") }}</div>
                            </div>

                            <div v-if="monitor.type === 'snmp'" class="my-3">
                                <label for="snmp_version" class="form-label">{{ $t("SNMP Version") }}</label>
                                <select id="snmp_version" v-model="monitor.snmpVersion" class="form-select">
                                    <option value="1">SNMPv1</option>
                                    <option value="2c">SNMPv2c</option>
                                    <option value="3">SNMPv3</option>
                                </select>
                            </div>
                            <div v-if="monitor.type === 'snmp' && monitor.snmpVersion === '3'" class="my-3">
                                <label for="snmp_v3_username" class="form-label">
                                    {{ $t("snmpV3Username") }}
                                </label>

                                <input
                                    id="snmp_v3_username"
                                    v-model="monitor.snmpV3Username"
                                    type="text"
                                    class="form-control"
                                    placeholder="SNMPv3 username"
                                    required
                                />
                            </div>

                            <div v-if="monitor.type === 'smtp'" class="my-3">
                                <label for="smtp_security" class="form-label">{{ $t("SMTP Security") }}</label>
                                <select id="smtp_security" v-model="monitor.smtpSecurity" class="form-select">
                                    <option value="secure">SMTPS</option>
                                    <option value="nostarttls">{{ $t("Ignore STARTTLS") }}</option>
                                    <option value="starttls">{{ $t("Use STARTTLS") }}</option>
                                </select>
                                <div class="form-text">
                                    {{ $t("smtpHelpText") }}
                                </div>
                            </div>

                            <div v-if="monitor.type === 'port'" class="my-3">
                                <label for="port_security" class="form-label">{{ $t("SSL/TLS") }}</label>
                                <select id="port_security" v-model="monitor.smtpSecurity" class="form-select">
                                    <option value="nostarttls">{{ $t("None") }}</option>
                                    <option value="secure">SSL</option>
                                    <option value="starttls">STARTTLS</option>
                                </select>
                            </div>

                            <!-- Expected TLS Alert (for TCP monitor mTLS verification) -->
                            <template v-if="monitor.type === 'port'">
                                <div class="my-3">
                                    <label for="expected_tls_alert" class="form-label">
                                        {{ $t("Expected TLS Alert") }}
                                    </label>
                                    <select
                                        id="expected_tls_alert"
                                        v-model="monitor.expectedTlsAlert"
                                        class="form-select"
                                    >
                                        <option value="none">{{ $t("None (Successful Connection)") }}</option>
                                        <!-- TLS alert names are from RFC 8446 spec and should NOT be translated -->
                                        <optgroup :label="$t('TLS Alerts')">
                                            <option value="certificate_required">certificate_required (116)</option>
                                            <option value="bad_certificate">bad_certificate (42)</option>
                                            <option value="certificate_unknown">certificate_unknown (46)</option>
                                            <option value="unknown_ca">unknown_ca (48)</option>
                                            <option value="access_denied">access_denied (49)</option>
                                            <option value="handshake_failure">handshake_failure (40)</option>
                                            <option value="certificate_expired">certificate_expired (45)</option>
                                            <option value="certificate_revoked">certificate_revoked (44)</option>
                                        </optgroup>
                                    </select>
                                    <i18n-t tag="div" class="form-text" keypath="expectedTlsAlertDescription">
                                        <template #code>
                                            <code>certificate_required</code>
                                        </template>
                                        <template #link>
                                            <a
                                                href="https://www.rfc-editor.org/rfc/rfc8446#section-6.2"
                                                target="_blank"
                                                rel="noopener noreferrer"
                                            >
                                                {{ $t("TLS Alert Spec") }}
                                            </a>
                                        </template>
                                    </i18n-t>
                                </div>
                            </template>

                            <!-- Json Query -->
                            <!-- For Json Query / SNMP -->
                            <div v-if="monitor.type === 'json-query' || monitor.type === 'snmp'" class="my-3">
                                <div class="my-2">
                                    <label for="jsonPath" class="form-label mb-0">
                                        {{ $t("Json Query Expression") }}
                                    </label>
                                    <i18n-t tag="div" class="form-text mb-2" keypath="jsonQueryDescription">
                                        <a href="https://jsonata.org/" target="_blank" rel="noopener noreferrer">
                                            jsonata.org
                                        </a>
                                        <a href="https://try.jsonata.org/" target="_blank" rel="noopener noreferrer">
                                            {{ $t("playground") }}
                                        </a>
                                    </i18n-t>
                                    <input
                                        id="jsonPath"
                                        v-model="monitor.jsonPath"
                                        type="text"
                                        class="form-control"
                                        placeholder="$"
                                        required
                                    />
                                </div>

                                <div class="d-flex align-items-start">
                                    <div class="me-2">
                                        <label for="json_path_operator" class="form-label">{{ $t("Condition") }}</label>
                                        <select
                                            id="json_path_operator"
                                            v-model="monitor.jsonPathOperator"
                                            class="form-select me-3"
                                            required
                                        >
                                            <option value=">">&gt;</option>
                                            <option value=">=">&gt;=</option>
                                            <option value="<">&lt;</option>
                                            <option value="<=">&lt;=</option>
                                            <option value="!=">&#33;=</option>
                                            <option value="==">==</option>
                                            <option value="contains">contains</option>
                                        </select>
                                    </div>
                                    <div class="flex-grow-1">
                                        <label for="expectedValue" class="form-label">{{ $t("Expected Value") }}</label>
                                        <input
                                            v-if="
                                                monitor.jsonPathOperator !== 'contains' &&
                                                monitor.jsonPathOperator !== '==' &&
                                                monitor.jsonPathOperator !== '!='
                                            "
                                            id="expectedValue"
                                            v-model="monitor.expectedValue"
                                            type="number"
                                            class="form-control"
                                            required
                                            step=".01"
                                        />
                                        <input
                                            v-else
                                            id="expectedValue"
                                            v-model="monitor.expectedValue"
                                            type="text"
                                            class="form-control"
                                            required
                                        />
                                    </div>
                                </div>
                            </div>

                            <!-- DNS Resolver Server -->
                            <!-- For DNS Type -->
                            <template v-if="monitor.type === 'dns'">
                                <div class="my-3">
                                    <label for="dns_resolve_server" class="form-label">
                                        {{ $t("Resolver Server(s)") }}
                                    </label>
                                    <input
                                        id="dns_resolve_server"
                                        v-model="monitor.dns_resolve_server"
                                        type="text"
                                        class="form-control"
                                        required
                                    />
                                    <div class="form-text">
                                        {{ $t("resolverserverDescription") }}
                                    </div>
                                </div>

                                <!-- Port -->
                                <div class="my-3">
                                    <label for="port" class="form-label">{{ $t("Port") }}</label>
                                    <input
                                        id="port"
                                        v-model="monitor.port"
                                        type="number"
                                        class="form-control"
                                        required
                                        min="0"
                                        max="65535"
                                        step="1"
                                    />
                                    <div class="form-text">
                                        {{ $t("dnsPortDescription") }}
                                    </div>
                                </div>

                                <div class="my-3">
                                    <label for="dns_resolve_type" class="form-label">
                                        {{ $t("Resource Record Type") }}
                                    </label>

                                    <!-- :allow-empty="false" is not working, set a default value instead https://github.com/shentao/vue-multiselect/issues/336   -->
                                    <VueMultiselect
                                        id="dns_resolve_type"
                                        v-model="monitor.dns_resolve_type"
                                        :options="dnsresolvetypeOptions"
                                        :multiple="false"
                                        :close-on-select="true"
                                        :clear-on-select="false"
                                        :preserve-search="false"
                                        :placeholder="$t('Pick a RR-Type...')"
                                        :preselect-first="false"
                                        :max-height="500"
                                        :taggable="false"
                                        data-testid="resolve-type-select"
                                    ></VueMultiselect>

                                    <div class="form-text">
                                        {{ $t("rrtypeDescription") }}
                                    </div>
                                </div>
                            </template>

                            <!-- Docker Container Name / ID -->
                            <!-- For Docker Type -->
                            <div v-if="monitor.type === 'docker'" class="my-3">
                                <label for="docker_container" class="form-label">{{ $t("Container Name / ID") }}</label>
                                <input
                                    id="docker_container"
                                    v-model="monitor.docker_container"
                                    type="text"
                                    class="form-control"
                                    required
                                />
                            </div>

                            <!-- Docker Host -->
                            <!-- For Docker Type -->
                            <div v-if="monitor.type === 'docker'" class="my-3">
                                <div class="mb-3">
                                    <label for="docker-host" class="form-label">{{ $t("Docker Host") }}</label>
                                    <ActionSelect
                                        id="docker-host"
                                        v-model="monitor.docker_host"
                                        :action-aria-label="$t('openModalTo', $t('Setup Docker Host'))"
                                        :options="dockerHostOptionsList"
                                        :disabled="$root.dockerHostList == null || $root.dockerHostList.length === 0"
                                        :icon="'plus'"
                                        :action="() => $refs.dockerHostDialog.show()"
                                        :required="true"
                                    />
                                </div>
                            </div>

                            <!-- MQTT (handled by EditMonitorMessageQueueOptions above) -->

                            <template v-if="monitor.type === 'radius'">
                                <div class="my-3">
                                    <label for="radius_username" class="form-label">Radius {{ $t("Username") }}</label>
                                    <input
                                        id="radius_username"
                                        v-model="monitor.radiusUsername"
                                        type="text"
                                        class="form-control"
                                        required
                                    />
                                </div>

                                <div class="my-3">
                                    <label for="radius_password" class="form-label">Radius {{ $t("Password") }}</label>
                                    <HiddenInput
                                        id="radius_password"
                                        v-model="monitor.radiusPassword"
                                        autocomplete="new-password"
                                        :required="true"
                                    />
                                </div>

                                <div class="my-3">
                                    <label for="radius_secret" class="form-label">{{ $t("RadiusSecret") }}</label>
                                    <HiddenInput
                                        id="radius_secret"
                                        v-model="monitor.radiusSecret"
                                        autocomplete="new-password"
                                        :required="true"
                                    />
                                    <div class="form-text">{{ $t("RadiusSecretDescription") }}</div>
                                </div>

                                <div class="my-3">
                                    <label for="radius_called_station_id" class="form-label">
                                        {{ $t("RadiusCalledStationId") }}
                                    </label>
                                    <input
                                        id="radius_called_station_id"
                                        v-model="monitor.radiusCalledStationId"
                                        type="text"
                                        class="form-control"
                                        required
                                    />
                                    <div class="form-text">{{ $t("RadiusCalledStationIdDescription") }}</div>
                                </div>

                                <div class="my-3">
                                    <label for="radius_calling_station_id" class="form-label">
                                        {{ $t("RadiusCallingStationId") }}
                                    </label>
                                    <input
                                        id="radius_calling_station_id"
                                        v-model="monitor.radiusCallingStationId"
                                        type="text"
                                        class="form-control"
                                        required
                                    />
                                    <div class="form-text">{{ $t("RadiusCallingStationIdDescription") }}</div>
                                </div>
                            </template>

                            <!-- SQL Server / PostgreSQL / MySQL / Oracle / Redis / MongoDB -->
                            <template
                                v-if="
                                    monitor.type === 'sqlserver' ||
                                    monitor.type === 'postgres' ||
                                    monitor.type === 'mysql' ||
                                    monitor.type === 'oracledb' ||
                                    monitor.type === 'redis' ||
                                    monitor.type === 'mongodb'
                                "
                            >
                                <div class="my-3">
                                    <label for="connectionString" class="form-label">
                                        {{ $t("Connection String") }}
                                    </label>
                                    <input
                                        id="connectionString"
                                        v-model="monitor.databaseConnectionString"
                                        type="text"
                                        class="form-control"
                                        required
                                    />
                                </div>
                            </template>

                            <template v-if="monitor.type === 'oracledb'">
                                <div class="my-3">
                                    <label for="oracledb-user" class="form-label">{{ $t("Username") }}</label>
                                    <input
                                        id="oracledb-user"
                                        v-model="monitor.basic_auth_user"
                                        type="text"
                                        class="form-control"
                                        required
                                    />
                                </div>

                                <div class="my-3">
                                    <label for="oracledb-pass" class="form-label">{{ $t("Password") }}</label>
                                    <HiddenInput
                                        id="oracledb-pass"
                                        v-model="monitor.basic_auth_pass"
                                        autocomplete="new-password"
                                        :required="true"
                                    />
                                </div>
                            </template>

                            <template v-if="monitor.type === 'system-service'">
                                <div class="my-3">
                                    <label for="system-service-name" class="form-label">{{ $t("Service Name") }}</label>
                                    <input
                                        id="system-service-name"
                                        v-model="monitor.system_service_name"
                                        type="text"
                                        class="form-control"
                                        required
                                        placeholder="nginx"
                                    />

                                    <div class="form-text">
                                        <template v-if="$root.info.runtime.platform === 'linux'">
                                            {{
                                                $t("systemServiceDescriptionLinux", {
                                                    service_name: monitor.system_service_name || "nginx",
                                                })
                                            }}
                                        </template>
                                        <template v-else-if="$root.info.runtime.platform === 'win32'">
                                            {{
                                                $t("systemServiceDescriptionWindows", {
                                                    service_name: monitor.system_service_name || "Dnscache",
                                                })
                                            }}
                                        </template>
                                        <template v-else>
                                            {{
                                                $t("systemServiceDescription", {
                                                    service_name: monitor.system_service_name || "nginx",
                                                })
                                            }}
                                        </template>

                                        <template
                                            v-if="
                                                !monitor.system_service_name ||
                                                /^[a-zA-Z0-9_\-\.\@\ ]+$/.test(monitor.system_service_name)
                                            "
                                        >
                                            <div v-if="$root.info.runtime.platform === 'linux'" class="mt-2">
                                                <div>
                                                    <i18n-t keypath="systemServiceCommandHint" tag="span">
                                                        <template #command>
                                                            <code>
                                                                systemctl is-active
                                                                {{ monitor.system_service_name || "nginx" }}
                                                            </code>
                                                        </template>
                                                    </i18n-t>
                                                </div>
                                                <div class="text-secondary small">
                                                    {{ $t("systemServiceExpectedOutput", ["active"]) }}
                                                </div>
                                            </div>
                                            <div v-else-if="$root.info.runtime.platform === 'win32'" class="mt-2">
                                                <div>
                                                    <i18n-t keypath="systemServiceCommandHint" tag="span">
                                                        <template #command>
                                                            <code>
                                                                (Get-Service -Name '{{
                                                                    (
                                                                        monitor.system_service_name || "Dnscache"
                                                                    ).replaceAll("'", "''")
                                                                }}').Status
                                                            </code>
                                                        </template>
                                                    </i18n-t>
                                                </div>
                                                <div class="text-secondary small">
                                                    {{ $t("systemServiceExpectedOutput", ["Running"]) }}
                                                </div>
                                            </div>
                                        </template>
                                    </div>
                                </div>
                            </template>

                            <template v-if="monitor.type === 'mysql'">
                                <div class="my-3">
                                    <label for="mysql-password" class="form-label">{{ $t("Password") }}</label>
                                    <!-- TODO: Rename monitor.radiusPassword to monitor.password for general use -->
                                    <HiddenInput
                                        id="mysql-password"
                                        v-model="monitor.radiusPassword"
                                        autocomplete="false"
                                    ></HiddenInput>
                                </div>
                            </template>

                            <!-- SQL Server / PostgreSQL / MySQL / Oracle -->
                            <template
                                v-if="
                                    monitor.type === 'sqlserver' ||
                                    monitor.type === 'postgres' ||
                                    monitor.type === 'mysql' ||
                                    monitor.type === 'oracledb'
                                "
                            >
                                <div class="my-3">
                                    <label for="sqlQuery" class="form-label">{{ $t("Query") }}</label>
                                    <textarea
                                        id="sqlQuery"
                                        v-model="monitor.databaseQuery"
                                        class="form-control"
                                        :placeholder="
                                            $t('Example:', [
                                                monitor.type === 'oracledb' ? 'SELECT 1 FROM DUAL' : 'SELECT 1',
                                            ])
                                        "
                                    ></textarea>
                                </div>
                            </template>

                            <!-- MongoDB -->
                            <template v-if="monitor.type === 'mongodb'">
                                <div class="my-3">
                                    <label for="mongodbCommand" class="form-label">{{ $t("Command") }}</label>
                                    <textarea
                                        id="mongodbCommand"
                                        v-model="monitor.databaseQuery"
                                        class="form-control"
                                        :placeholder="$t('Example:', ['{ &quot;ping&quot;: 1 }'])"
                                    ></textarea>
                                    <i18n-t tag="div" class="form-text" keypath="mongodbCommandDescription">
                                        <template #documentation>
                                            <a
                                                href="https://www.mongodb.com/docs/manual/reference/command/"
                                                target="_blank"
                                                rel="noopener noreferrer"
                                            >
                                                {{ $t("documentationOf", ["MongoDB"]) }}
                                            </a>
                                        </template>
                                    </i18n-t>
                                </div>
                                <div class="my-3">
                                    <label for="jsonPath" class="form-label">{{ $t("Json Query") }}</label>
                                    <input id="jsonPath" v-model="monitor.jsonPath" type="text" class="form-control" />

                                    <i18n-t tag="div" class="form-text" keypath="jsonQueryDescription">
                                        <a href="https://jsonata.org/" target="_blank" rel="noopener noreferrer">
                                            jsonata.org
                                        </a>
                                        <a href="https://try.jsonata.org/" target="_blank" rel="noopener noreferrer">
                                            {{ $t("here") }}
                                        </a>
                                    </i18n-t>
                                </div>
                                <div class="my-3">
                                    <label for="expectedValue" class="form-label">{{ $t("Expected Value") }}</label>
                                    <input
                                        id="expectedValue"
                                        v-model="monitor.expectedValue"
                                        type="text"
                                        class="form-control"
                                    />
                                </div>
                            </template>

                            <!-- Conditions -->
                            <EditMonitorConditions
                                v-if="supportsConditions && conditionVariables.length > 0"
                                v-model="monitor.conditions"
                                :condition-variables="conditionVariables"
                                class="my-3"
                            />

                            <!-- 止血式重构 P1: 计时类字段 → MonitorNetworkForm (纯 UI, 无 $root) -->
                            <MonitorNetworkForm
                                v-model="monitor"
                                :min-interval="minInterval"
                                :max-interval="maxInterval"
                                @interval-focus="lowIntervalConfirmation.editedValue = true"
                                @interval-blur="finishUpdateInterval"
                            />

                            </template>

                            <template v-if="activeTab === 'advanced'">
                            <h2 v-if="monitor.type !== 'push'" class="mt-5 mb-2">{{ $t("Advanced") }}</h2>

                            <EditMonitorAdvancedToggles
                                v-model="monitor"
                                :show-domain-expiry-notification="showDomainExpiryNotification"
                                :domain-expiry-unsupported-reason="domainExpiryUnsupportedReason"
                            />
                            <EditMonitorPingOptions v-model="monitor" />

                            <!-- Websocket Upgrade only -->
                            <template v-if="monitor.type === 'websocket-upgrade'">
                                <div class="my-3">
                                    <label for="acceptedStatusCodes" class="form-label">
                                        {{ $t("Accepted Status Codes") }}
                                    </label>

                                    <VueMultiselect
                                        id="acceptedStatusCodes"
                                        v-model="monitor.accepted_statuscodes"
                                        :options="acceptedWebsocketCodeOptions"
                                        :multiple="true"
                                        :close-on-select="false"
                                        :clear-on-select="false"
                                        :preserve-search="true"
                                        :placeholder="$t('Pick Accepted Status Codes...')"
                                        :preselect-first="false"
                                        :max-height="600"
                                        :taggable="true"
                                    ></VueMultiselect>

                                    <div class="form-text">
                                        {{ $t("acceptedStatusCodesDescription") }}
                                    </div>
                                    <i18n-t tag="div" class="form-text" keypath="wsCodeDescription">
                                        <template #rfc6455>
                                            <a
                                                href="https://datatracker.ietf.org/doc/html/rfc6455#section-7.4"
                                                target="_blank"
                                                rel="noopener noreferrer"
                                            >
                                                RFC 6455
                                            </a>
                                        </template>
                                    </i18n-t>
                                </div>
                            </template>

                            <!-- HTTP / Keyword / JSON-query advanced options -->
                            <EditMonitorHttpAdvanced
                                v-model="monitor"
                                :accepted-status-code-options="acceptedStatusCodeOptions"
                            />

                            <!-- Globalping Accepted Status Codes (standalone, non-HTTP subtype) -->
                            <div v-if="monitor.type === 'globalping' && monitor.subtype === 'http'" class="my-3">
                                <label for="acceptedStatusCodes" class="form-label">
                                    {{ $t("Accepted Status Codes") }}
                                </label>
                                <VueMultiselect
                                    id="acceptedStatusCodes"
                                    v-model="monitor.accepted_statuscodes"
                                    :options="acceptedStatusCodeOptions"
                                    :multiple="true"
                                    :close-on-select="false"
                                    :clear-on-select="false"
                                    :preserve-search="true"
                                    :placeholder="$t('Pick Accepted Status Codes...')"
                                    :preselect-first="false"
                                    :max-height="600"
                                    :taggable="true"
                                ></VueMultiselect>
                                <div class="form-text">
                                    {{ $t("acceptedStatusCodesDescription") }}
                                </div>
                            </div>

                            <!-- Parent Monitor -->
                            <div class="my-3">
                                <label for="monitorGroupSelector" class="form-label">{{ $t("Monitor Group") }}</label>
                                <ActionSelect
                                    id="monitorGroupSelector"
                                    v-model="monitor.parent"
                                    :action-aria-label="$t('openModalTo', 'setup a new monitor group')"
                                    :options="parentMonitorOptionsList"
                                    :disabled="sortedGroupMonitorList.length === 0 && draftGroupName == null"
                                    :icon="'plus'"
                                    :action="() => $refs.createGroupDialog.show()"
                                />
                            </div>

                            <!-- Description -->
                            <div class="my-3">
                                <label for="description" class="form-label">{{ $t("Description") }}</label>
                                <input
                                    id="description"
                                    v-model="monitor.description"
                                    type="text"
                                    class="form-control"
                                />
                                <div class="form-text">{{ $t("descriptionHelpText") }}</div>
                            </div>



                            </template>

                            <!-- Tags Manager: v-show（非 v-if）确保组件始终挂载，
                                 无论当前处于哪个 Tab，$refs.tagsManager 永远有效。 -->
                            <div v-show="activeTab === 'advanced'" class="my-3">
                                <tags-manager ref="tagsManager" :pre-selected-tags="monitor.tags"></tags-manager>
                            </div>

                        </div>

                        <div class="col-md-6">
                            <template v-if="activeTab === 'general'">
                            <div v-if="$root.isMobile" class="mt-3" />

                            <!-- 止血式重构 P1: Notifications → AlertPolicyForm (纯 UI, 无 $root) -->
                            <AlertPolicyForm
                                v-model="monitor"
                                :notification-list="$root.notificationList"
                                @request-edit-notification="id => $refs.notificationDialog.show(id)"
                                @request-add-notification="$refs.notificationDialog.show()"
                            />

                            </template>
                            <template v-if="activeTab === 'advanced'">

                            <EditMonitorProxySettings
                                v-model="monitor"
                                @show-proxy-dialog="id => $refs.proxyDialog.show(id)"
                            />

                            <!-- Kafka SASL (handled by EditMonitorMessageQueueOptions above) -->

                            <EditMonitorHttpOptions
                                v-model="monitor"
                                :body-placeholder="bodyPlaceholder"
                                :headers-placeholder="headersPlaceholder"
                            >
                                <template #auth>
                                    <!-- HTTP Auth extracted to component -->
                                    <EditMonitorAuthOptions v-model="monitor" />
                                </template>
                            </EditMonitorHttpOptions>

                            <EditMonitorGlobalpingHttpOptions
                                v-model="monitor"
                                :headers-placeholder="headersPlaceholder"
                            />

                            <!-- gRPC Options extracted to component -->
                            <EditMonitorGrpcOptions v-model="monitor" />
                            </template>
                        </div>
                    </div>

                    <div class="fixed-bottom-bar p-3">
                        <button
                            id="monitor-submit-btn"
                            class="btn btn-primary"
                            type="submit"
                            :disabled="processing"
                            data-testid="save-button"
                        >
                            {{ $t("Save") }}
                        </button>
                    </div>
                </div>
            </form>

            <NotificationDialog ref="notificationDialog" @added="addedNotification" />
            <DockerHostDialog ref="dockerHostDialog" @added="addedDockerHost" />
            <ProxyDialog ref="proxyDialog" @added="addedProxy" />
            <CreateGroupDialog ref="createGroupDialog" @added="addedDraftGroup" />
            <RemoteBrowserDialog ref="remoteBrowserDialog" />
            <Confirm
                ref="confirmLowIntervalValue"
                btn-style="btn-danger"
                :yes-text="$t('Confirm')"
                :no-text="$t('Cancel')"
                @yes="handleIntervalConfirm"
            >
                <p>{{ $t("lowIntervalWarning") }}</p>
                <p>{{ $t("Please use this option carefully!") }}</p>
            </Confirm>
        </div>
    </transition>
</template>

<script>
import VueMultiselect from "vue-multiselect";
import { useToast } from "vue-toastification";
import ActionSelect from "../components/ActionSelect.vue";
import CopyableInput from "../components/CopyableInput.vue";
import CreateGroupDialog from "../components/CreateGroupDialog.vue";
import Confirm from "../components/Confirm.vue";
import NotificationDialog from "../components/NotificationDialog.vue";
import DockerHostDialog from "../components/DockerHostDialog.vue";
import RemoteBrowserDialog from "../components/RemoteBrowserDialog.vue";
import ProxyDialog from "../components/ProxyDialog.vue";
import TagsManager from "../components/TagsManager.vue";
import {
    genSecret,
    MAX_INTERVAL_SECOND,
    MIN_INTERVAL_SECOND,
    sleep,
    TYPES_WITH_DOMAIN_EXPIRY_SUPPORT_VIA_FIELD,
} from "../util.ts";
import { timeDurationFormatter } from "../util-frontend";
import isFQDN from "validator/lib/isFQDN";
import isIP from "validator/lib/isIP";
import HiddenInput from "../components/HiddenInput.vue";
import EditMonitorConditions from "../components/EditMonitorConditions.vue";
import PhysicalAssetForm from "../components/PhysicalAssetForm.vue";
import InventoryPickerPanel from "../components/InventoryPickerPanel.vue";
import PPPoEForm from "../components/PPPoEForm.vue";
import TopologyRelationForm from "../components/TopologyRelationForm.vue";
import GeoLocationForm from "../components/GeoLocationForm.vue";
import EditMonitorAuthOptions from "../components/EditMonitorAuthOptions.vue";
import EditMonitorGrpcOptions from "../components/EditMonitorGrpcOptions.vue";
import EditMonitorMessageQueueOptions from "../components/EditMonitorMessageQueueOptions.vue";
import EditMonitorGlobalpingOptions from "../components/EditMonitorGlobalpingOptions.vue";
import EditMonitorResponseSettings from "../components/EditMonitorResponseSettings.vue";
import EditMonitorProxySettings from "../components/EditMonitorProxySettings.vue";
import EditMonitorAdvancedToggles from "../components/EditMonitorAdvancedToggles.vue";
import EditMonitorPingOptions from "../components/EditMonitorPingOptions.vue";
import EditMonitorHttpOptions from "../components/EditMonitorHttpOptions.vue";
import EditMonitorHttpAdvanced from "../components/EditMonitorHttpAdvanced.vue";
import EditMonitorGlobalpingHttpOptions from "../components/EditMonitorGlobalpingHttpOptions.vue";
import AlertPolicyForm from "../components/AlertPolicyForm.vue";
import MonitorNetworkForm from "../components/MonitorNetworkForm.vue";
import { validateMonitorPayload, formatMonitorPayload } from "../services/MonitorPayloadBuilder.js";
import { buildInventoryDeployPreset } from "../services/InventoryDeployPreset.js";
import { DEFAULT_DATA_CABLE_TYPE, DEFAULT_POWER_CABLE_TYPE } from "../constants/cableTypes.js";


const toast = useToast();

const pushTokenLength = 32;

const defaultValueList = {
    http: {
        url: "http://",
        accepted_statuscodes: ["200-299"],
    },
    "websocket-upgrade": {
        url: "wss://",
        accepted_statuscodes: ["1000"],
    },
};

const monitorDefaults = {
    type: "http",
    name: "",
    parent: null,
    url: defaultValueList.http.url,
    wsSubprotocol: "",
    method: "GET",
    protocol: null,
    location: "world",
    ipFamily: null,
    interval: 60,
    humanReadableInterval: timeDurationFormatter.secondsToHumanReadableFormat(60),
    retryInterval: 60,
    resendInterval: 0,
    maxretries: 0,
    retryOnlyOnStatusCodeFailure: false,
    notificationIDList: {},
    ignoreTls: false,
    upsideDown: false,
    expiryNotification: false,
    domainExpiryNotification: true,
    maxredirects: 10,
    accepted_statuscodes: defaultValueList.http.accepted_statuscodes,
    saveResponse: false,
    saveErrorResponse: true,
    responseMaxLength: 1024,
    dns_resolve_type: "A",
    dns_resolve_server: "",
    docker_container: "",
    docker_host: null,
    proxyId: null,
    basic_auth_user: "",
    basic_auth_pass: "",
    mqttUsername: "",
    mqttPassword: "",
    mqttTopic: "",
    mqttWebsocketPath: "",
    mqttSuccessMessage: "",
    mqttCheckType: "keyword",
    authMethod: null,
    oauth_auth_method: "client_secret_basic",
    httpBodyEncoding: "json",
    kafkaProducerBrokers: [],
    kafkaProducerSaslOptions: {
        mechanism: "None",
    },
    cacheBust: false,
    kafkaProducerSsl: false,
    kafkaProducerAllowAutoTopicCreation: false,
    gamedigGivenPortOnly: true,
    remote_browser: null,
    screenshot_delay: 0,
    rabbitmqNodes: [],
    rabbitmqUsername: "",
    rabbitmqPassword: "",
    conditions: [],
    system_service_name: "",

    // Physical asset fields
    latitude: null,
    longitude: null,
    macAddress: null,
    physicalStatus: null,
    district: null,
    device_role: "standard",
    upstream_data_id: null,
    data_cable_type: DEFAULT_DATA_CABLE_TYPE,
    upstream_power_id: null,
    power_cable_type: DEFAULT_POWER_CABLE_TYPE,
    pppoe_username: null,
};

export default {
    components: {
        HiddenInput,
        ActionSelect,
        ProxyDialog,
        CopyableInput,
        CreateGroupDialog,
        Confirm,
        NotificationDialog,
        DockerHostDialog,
        RemoteBrowserDialog,
        TagsManager,
        VueMultiselect,
        EditMonitorConditions,
        PhysicalAssetForm,
        PPPoEForm,
        TopologyRelationForm,
        GeoLocationForm,
        EditMonitorAuthOptions,
        EditMonitorGrpcOptions,
        EditMonitorMessageQueueOptions,
        EditMonitorGlobalpingOptions,
        EditMonitorResponseSettings,
        EditMonitorProxySettings,
        EditMonitorAdvancedToggles,
        EditMonitorPingOptions,
        EditMonitorHttpOptions,
        EditMonitorHttpAdvanced,
        EditMonitorGlobalpingHttpOptions,
        AlertPolicyForm,
        MonitorNetworkForm,
        InventoryPickerPanel,
    },

    data() {
        return {
            unassignedCount: null,
            activeTab: "general",
            minInterval: MIN_INTERVAL_SECOND,
            maxInterval: MAX_INTERVAL_SECOND,
            processing: false,
            monitor: {
                notificationIDList: {},
                // Do not add default value here, please check init() method
            },
            domainExpiryUnsupportedReason: null,
            checkDomainDebounce: null,
            acceptedStatusCodeOptions: [],
            acceptedWebsocketCodeOptions: [],
            dnsresolvetypeOptions: [],
            globalpingdnsresolvetypeoptions: [],
            kafkaSaslMechanismOptions: [],
            gameList: null,
            connectionStringTemplates: {
                sqlserver:
                    "Server=<hostname>,<port>;Database=<your database>;User Id=<your user id>;Password=<your password>;Encrypt=<true/false>;TrustServerCertificate=<Yes/No>;Connection Timeout=<int>",
                postgres: "postgres://username:password@host:port/database",
                mysql: "mysql://username:password@host:port/database",
                oracledb: "localhost:1521/FREEPDB1",
                redis: "redis://user:password@host:port",
                mongodb: "mongodb://username:password@host:port/database",
            },
            draftGroupName: null,
            // Inventory integration
            inventoryAssetId: null,
            applyingInventoryPreset: false,
            remoteBrowsersEnabled: false,
            lowIntervalConfirmation: {
                confirmed: false,
                editedValue: false,
            },
        };
    },

    computed: {
        timeoutStep() {
            return this.monitor.type === "ping" ? 1 : 0.1;
        },

        timeoutMin() {
            return this.monitor.type === "ping" ? 1 : 0;
        },

        timeoutMax() {
            return this.monitor.type === "ping" ? 60 : undefined;
        },

        defaultFriendlyName() {
            if (this.monitor.hostname) {
                return this.monitor.hostname;
            }
            if (this.monitor.system_service_name) {
                return this.monitor.system_service_name;
            }
            if (this.monitor.url) {
                if (this.monitor.url !== "http://" && this.monitor.url !== "https://") {
                    // Ensure monitor without a URL is not affected by invisible URL.
                    try {
                        const url = new URL(this.monitor.url);
                        return url.hostname;
                    } catch (e) {
                        return this.monitor.url.replace(/https?:\/\//, "");
                    }
                }
            }
            // Default placeholder if neither hostname nor URL is available
            return this.$t("defaultFriendlyName");
        },

        showDomainExpiryNotification() {
            return this.monitor.type in TYPES_WITH_DOMAIN_EXPIRY_SUPPORT_VIA_FIELD;
        },

        pageName() {
            let name = "Add New Monitor";
            if (this.isClone) {
                name = "Clone Monitor";
            } else if (this.isEdit) {
                name = "Edit";
            }
            return this.$t(name);
        },

        remoteBrowsersOptions() {
            return this.$root.remoteBrowserList.map((browser) => {
                return {
                    label: browser.name,
                    value: browser.id,
                };
            });
        },

        remoteBrowsersToggle: {
            get() {
                return this.remoteBrowsersEnabled || this.monitor.remote_browser != null;
            },
            set(value) {
                if (value) {
                    this.remoteBrowsersEnabled = true;
                    if (this.monitor.remote_browser == null && this.$root.remoteBrowserList.length > 0) {
                        // set a default remote browser if there is one. Otherwise, the user will have to select one manually.
                        this.monitor.remote_browser = this.$root.remoteBrowserList[0].id;
                    }
                } else {
                    this.remoteBrowsersEnabled = false;
                    this.monitor.remote_browser = null;
                }
            },
        },

        isAdd() {
            return this.$route.path === "/add";
        },

        isClone() {
            return this.$route.path.startsWith("/clone");
        },

        isEdit() {
            return this.$route.path.startsWith("/edit");
        },

        pushURL() {
            return this.$root.baseURL + "/api/push/" + this.monitor.pushToken + "?status=up&msg=OK&ping=";
        },

        bodyPlaceholder() {
            if (this.monitor && this.monitor.httpBodyEncoding && this.monitor.httpBodyEncoding === "xml") {
                return this.$t("Example:", [
                    `
<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
  <soap:Body>
    <Uptime>Kuma</Uptime>
  </soap:Body>
</soap:Envelope>`,
                ]);
            }
            if (this.monitor && this.monitor.httpBodyEncoding === "form") {
                return this.$t("Example:", ["key1=value1&key2=value2"]);
            }
            return this.$t("Example:", [
                `
{
    "key": "value"
}`,
            ]);
        },

        headersPlaceholder() {
            return this.$t("Example:", [
                `
{
    "HeaderName": "HeaderValue"
}`,
            ]);
        },

        currentGameObject() {
            if (this.gameList) {
                for (let game of this.gameList) {
                    if (game.keys[0] === this.monitor.game) {
                        return game;
                    }
                }
            }
            return null;
        },

        // Filter result by active state, weight and alphabetical
        // Only return groups which arent't itself and one of its decendants
        sortedGroupMonitorList() {
            let result = Object.values(this.$root.monitorList);

            // Only groups, not itself, not a decendant
            result = result.filter(
                (monitor) =>
                    monitor.type === "group" &&
                    monitor.id !== this.monitor.id &&
                    !this.monitor.childrenIDs?.includes(monitor.id)
            );

            // Filter result by active state, weight and alphabetical
            result.sort((m1, m2) => {
                if (m1.active !== m2.active) {
                    if (m1.active === 0) {
                        return 1;
                    }

                    if (m2.active === 0) {
                        return -1;
                    }
                }

                if (m1.weight !== m2.weight) {
                    if (m1.weight > m2.weight) {
                        return -1;
                    }

                    if (m1.weight < m2.weight) {
                        return 1;
                    }
                }

                return m1.pathName.localeCompare(m2.pathName);
            });

            return result;
        },

        /**
         * Generates the parent monitor options list based on the sorted group monitor list and draft group name.
         * @returns {Array} The parent monitor options list.
         */
        parentMonitorOptionsList() {
            let list = [];
            if (this.sortedGroupMonitorList.length === 0 && this.draftGroupName == null) {
                list = [
                    {
                        label: this.$t("noGroupMonitorMsg"),
                        value: null,
                    },
                ];
            } else {
                list = [
                    {
                        label: this.$t("None"),
                        value: null,
                    },
                    ...this.sortedGroupMonitorList.map((monitor) => {
                        return {
                            label: monitor.pathName,
                            value: monitor.id,
                        };
                    }),
                ];
            }

            if (this.draftGroupName != null) {
                list = [
                    {
                        label: this.draftGroupName,
                        value: -1,
                    },
                ].concat(list);
            }

            return list;
        },

        dockerHostOptionsList() {
            if (this.$root.dockerHostList && this.$root.dockerHostList.length > 0) {
                return this.$root.dockerHostList.map((host) => {
                    return {
                        label: host.name,
                        value: host.id,
                    };
                });
            } else {
                return [
                    {
                        label: this.$t("noDockerHostMsg"),
                        value: null,
                    },
                ];
            }
        },

        supportsConditions() {
            return this.$root.monitorTypeList[this.monitor.type]?.supportsConditions || false;
        },

        conditionVariables() {
            return this.$root.monitorTypeList[this.monitor.type]?.conditionVariables || [];
        },
    },
    watch: {
        "$root.proxyList"() {
            if (this.isAdd) {
                if (this.$root.proxyList && !this.monitor.proxyId) {
                    const proxy = this.$root.proxyList.find((proxy) => proxy.default);

                    if (proxy) {
                        this.monitor.proxyId = proxy.id;
                    }
                }
            }
        },

        "$route.fullPath"() {
            this.init();
        },

        "monitor.device_role"(newVal) {
            if (this.applyingInventoryPreset) {
                return;
            }
            const manualRoles = ['router', 'standard_switch', 'ring_switch', 'power_node', 'ats_power_node', 'starlink'];
            if (manualRoles.includes(newVal)) {
                this.monitor.type = 'manual';
            }
        },

        "monitor.parent"(newVal) {
            if (newVal) {
                let groupName = null;
                if (newVal === -1) {
                    groupName = this.draftGroupName;
                } else {
                    const group = this.sortedGroupMonitorList.find(g => g.id === newVal);
                    groupName = group ? group.name : null;
                }

                if (groupName && this.$refs.tagsManager) {
                    this.$refs.tagsManager.autoAddTagByName(groupName);
                }
            }
        },

        "monitor.interval"(value, oldValue) {
            // Link interval and retryInterval if they are the same value.
            if (this.monitor.retryInterval === oldValue) {
                this.monitor.retryInterval = value;
            }
            // Converting monitor.interval to human readable format.
            this.monitor.humanReadableInterval = timeDurationFormatter.secondsToHumanReadableFormat(value);
        },

        "monitor.timeout"(value, oldValue) {
            if (this.monitor.type === "ping") {
                this.finishUpdateInterval();
            } else {
                // keep timeout within 80% range
                if (value && value !== oldValue) {
                    this.monitor.timeout = this.clampTimeout(value);
                }
            }
        },

        "monitor.ping_count"() {
            if (this.monitor.type === "ping") {
                this.finishUpdateInterval();
            }
        },

        "monitor.ping_per_request_timeout"() {
            if (this.monitor.type === "ping") {
                this.finishUpdateInterval();
            }
        },

        showDomainExpiryNotification() {
            this.checkDomain();
        },

        "monitor.hostname"() {
            this.checkDomain();
        },

        "monitor.url"() {
            this.checkDomain();
        },

        "monitor.grpcUrl"() {
            this.checkDomain();
        },

        "monitor.type"(newType, oldType) {
            this.checkDomain();

            if (newType === "globalping" && !this.monitor.subtype) {
                this.monitor.subtype = "ping";
            }

            if (newType === "dns" && !this.monitor.dns_resolve_server) {
                this.monitor.dns_resolve_server = "1.1.1.1";
            }

            // Change to websocket-upgrade (override http defaults)
            if (newType === "websocket-upgrade") {
                if (!this.monitor.url || this.monitor.url === defaultValueList.http.url) {
                    this.monitor.url = defaultValueList["websocket-upgrade"].url;
                }

                if (
                    !this.monitor.accepted_statuscodes ||
                    (this.monitor.accepted_statuscodes.length === 1 &&
                        this.monitor.accepted_statuscodes[0] === defaultValueList.http.accepted_statuscodes)
                ) {
                    this.monitor.accepted_statuscodes = defaultValueList["websocket-upgrade"].accepted_statuscodes;
                }
            }

            // Change to http (override websocket-upgrade defaults)
            // Because user may see wss:// and default to http code 1000, which is strange for http monitor.
            if (["http", "keyword", "real-browser"].includes(newType)) {
                if (!this.monitor.url || this.monitor.url === defaultValueList["websocket-upgrade"].url) {
                    this.monitor.url = defaultValueList.http.url;
                }

                if (
                    !this.monitor.accepted_statuscodes ||
                    (this.monitor.accepted_statuscodes.length === 1 &&
                        this.monitor.accepted_statuscodes[0] ===
                            defaultValueList["websocket-upgrade"].accepted_statuscodes)
                ) {
                    this.monitor.accepted_statuscodes = defaultValueList.http.accepted_statuscodes;
                }
            }

            if (this.monitor.type === "push") {
                if (this.$root.canManagePushUrl && !this.monitor.pushToken) {
                    // ideally this would require checking if the generated token is already used
                    // it's very unlikely to get a collision though (62^32 ~ 2.27265788 * 10^57 unique tokens)
                    this.monitor.pushToken = genSecret(pushTokenLength);
                }
            }

            // Set default port for DNS if not already defined
            if (!this.monitor.port || this.monitor.port === "53" || this.monitor.port === "1812") {
                if (this.monitor.type === "dns") {
                    this.monitor.port = "53";
                } else if (this.monitor.type === "radius") {
                    this.monitor.port = "1812";
                } else if (this.monitor.type === "snmp") {
                    this.monitor.port = "161";
                } else if (this.monitor.type === "globalping" && this.monitor.subtype === "ping") {
                    this.monitor.port = "80";
                } else {
                    this.monitor.port = undefined;
                }
            }

            // Set a default timeout if the monitor type has changed or if it's a new monitor
            if (!this.applyingInventoryPreset && (oldType || this.isAdd)) {
                if (this.monitor.type === "snmp") {
                    // snmp is not expected to be executed via the internet => we can choose a lower default timeout
                    this.monitor.timeout = 5;
                } else if (this.monitor.type === "ping") {
                    this.monitor.timeout = 10;
                } else {
                    this.monitor.timeout = 48;
                }
            }

            // Set default SNMP version
            if (!this.monitor.snmpVersion) {
                this.monitor.snmpVersion = "2c";
            }

            // Set default jsonPath
            if (!this.monitor.jsonPath) {
                this.monitor.jsonPath = "$";
            }

            // Set default condition for jsonPathOperator
            if (!this.monitor.jsonPathOperator) {
                this.monitor.jsonPathOperator = "==";
            }

            // Get the game list from server
            if (this.monitor.type === "gamedig") {
                this.$root.getSocket().emit("getGameList", (res) => {
                    if (res.ok) {
                        this.gameList = res.gameList;
                    } else {
                        this.$root.toastError(res.msg);
                    }
                });
            }

            // Set default database connection string if empty or it is a template from another database monitor type
            for (let monitorType in this.connectionStringTemplates) {
                if (this.monitor.type === monitorType) {
                    let isTemplate = false;
                    for (let key in this.connectionStringTemplates) {
                        if (this.monitor.databaseConnectionString === this.connectionStringTemplates[key]) {
                            isTemplate = true;
                            break;
                        }
                    }
                    if (!this.monitor.databaseConnectionString || isTemplate) {
                        this.monitor.databaseConnectionString = this.connectionStringTemplates[monitorType];
                    }
                    break;
                }
            }

            // Reset conditions since condition variables likely change:
            if (oldType && newType !== oldType) {
                this.monitor.conditions = [];
            }
        },

        "monitor.subtype"(newSubtype, oldSubtype) {
            if (!oldSubtype && !this.monitor.protocol) {
                if (newSubtype === "ping") {
                    this.monitor.protocol = "ICMP";
                } else if (newSubtype === "dns") {
                    this.monitor.protocol = "UDP";
                } else if (newSubtype === "http") {
                    this.monitor.protocol = null;
                }
            }

            if (!oldSubtype && this.monitor.port === undefined) {
                if (newSubtype === "dns") {
                    this.monitor.port = "53";
                }
            }

            if (newSubtype !== oldSubtype) {
                if (newSubtype === "ping") {
                    this.monitor.protocol = "ICMP";
                    this.monitor.port = "80";
                } else if (newSubtype === "dns") {
                    this.monitor.protocol = "UDP";
                    this.monitor.port = "53";
                } else if (newSubtype === "http") {
                    this.monitor.protocol = null;
                }
            }

            if (newSubtype === "http") {
                if (this.monitor.keyword) {
                    this.monitor.responsecheck = "keyword";
                } else if (this.monitor.expectedValue) {
                    this.monitor.responsecheck = "json-query";
                } else {
                    this.monitor.responsecheck = null;
                }
            }
        },

        "monitor.responsecheck"(newSubtype) {
            if (newSubtype !== "keyword") {
                this.monitor.keyword = null;
            }
            if (newSubtype !== "json-query") {
                this.monitor.expectedValue = null;
            }
        },

        currentGameObject(newGameObject, previousGameObject) {
            if (!this.monitor.port || (previousGameObject && previousGameObject.options.port === this.monitor.port)) {
                this.monitor.port = newGameObject.options.port;
            }
            this.monitor.game = newGameObject.keys[0];
        },

        "monitor.ignoreTls"(newVal) {
            if (newVal) {
                this.monitor.expiryNotification = false;
            }
        },
    },
    mounted() {
        this.init();

        let acceptedStatusCodeOptions = ["100-199", "200-299", "300-399", "400-499", "500-599"];

        let acceptedWebsocketCodeOptions = [];

        let dnsresolvetypeOptions = ["A", "AAAA", "CAA", "CNAME", "MX", "NS", "PTR", "SOA", "SRV", "TXT"];
        const globalpingdnsresolvetypeoptions = [
            "A",
            "AAAA",
            "ANY",
            "CNAME",
            "DNSKEY",
            "DS",
            "HTTPS",
            "MX",
            "NS",
            "NSEC",
            "PTR",
            "RRSIG",
            "SOA",
            "SRV",
            "SVCB",
            "TXT",
        ];

        let kafkaSaslMechanismOptions = ["None", "plain", "scram-sha-256", "scram-sha-512", "aws"];

        for (let i = 100; i <= 999; i++) {
            acceptedStatusCodeOptions.push(i.toString());
        }

        for (let i = 1000; i <= 4999; i++) {
            acceptedWebsocketCodeOptions.push(i.toString());
        }

        this.acceptedWebsocketCodeOptions = acceptedWebsocketCodeOptions;
        this.acceptedStatusCodeOptions = acceptedStatusCodeOptions;
        this.dnsresolvetypeOptions = dnsresolvetypeOptions;
        this.globalpingdnsresolvetypeoptions = globalpingdnsresolvetypeoptions;
        this.kafkaSaslMechanismOptions = kafkaSaslMechanismOptions;
    },
    methods: {
        /**
         * Initialize the edit monitor form
         * @returns {void}
         */
        init() {
            if (this.isAdd) {
                this.monitor = {
                    ...monitorDefaults,
                    ping_count: 3,
                    ping_numeric: true,
                    packetSize: 56,
                    ping_per_request_timeout: 2,
                };

                if (this.$root.proxyList && !this.monitor.proxyId) {
                    const proxy = this.$root.proxyList.find((proxy) => proxy.default);

                    if (proxy) {
                        this.monitor.proxyId = proxy.id;
                    }
                }

                for (let i = 0; i < this.$root.notificationList.length; i++) {
                    if (this.$root.notificationList[i].isDefault === true) {
                        this.monitor.notificationIDList[this.$root.notificationList[i].id] = true;
                    }
                }

                if (this.$route.query.inventoryAssetId) {
                    this.$root.getSocket().emit("getInventoryAsset", parseInt(this.$route.query.inventoryAssetId), (res) => {
                        if (res.ok && res.data) {
                            if (this.$refs.inventoryPicker) {
                                this.$refs.inventoryPicker.selected = res.data;
                            }
                            this.onInventoryAssetSelected(res.data);
                        }
                    });
                }
            } else if (this.isEdit || this.isClone) {
                this.$root.getSocket().emit("getMonitor", this.$route.params.id, (res) => {
                    if (res.ok) {
                        if (this.isClone) {
                            // Reset push token for cloned monitors
                            if (res.monitor.type === "push") {
                                res.monitor.pushToken = undefined;
                            }
                        }

                        this.monitor = res.monitor;

                        if (this.isClone) {
                            /*
                             * Cloning a monitor will include properties that can not be posted to backend
                             * as they are not valid columns in the SQLite table.
                             */
                            this.monitor.id = undefined; // Remove id when cloning as we want a new id
                            this.monitor.includeSensitiveData = undefined;
                            this.monitor.maintenance = undefined;
                            // group monitor fields
                            this.monitor.childrenIDs = undefined;
                            this.monitor.forceInactive = undefined;
                            this.monitor.path = undefined;
                            this.monitor.pathName = undefined;
                            this.monitor.screenshot = undefined;

                            this.monitor.name = this.$t("cloneOf", [this.monitor.name]);
                            this.$refs.tagsManager.newTags = this.monitor.tags.map((monitorTag) => {
                                return {
                                    id: monitorTag.tag_id,
                                    name: monitorTag.name,
                                    color: monitorTag.color,
                                    value: monitorTag.value,
                                    new: true,
                                };
                            });
                            this.monitor.tags = undefined;
                        }

                        if (this.monitor.type === "globalping" && this.monitor.subtype === "http") {
                            if (this.monitor.keyword) {
                                this.monitor.responsecheck = "keyword";
                            } else if (this.monitor.expectedValue) {
                                this.monitor.responsecheck = "json-query";
                            } else {
                                this.monitor.responsecheck = null;
                            }
                        }

                        // Handling for monitors that are created before 1.7.0
                        if (this.monitor.retryInterval === 0) {
                            this.monitor.retryInterval = this.monitor.interval;
                        }
                        // Handling for monitors that are missing/zeroed timeout
                        if (!this.monitor.timeout) {
                            if (this.monitor.type === "ping") {
                                // set to default
                                this.monitor.timeout = 10;
                            } else {
                                this.monitor.timeout = ~~(this.monitor.interval * 8) / 10;
                            }
                        }
                    } else {
                        this.$root.toastError(res.msg);
                    }
                });
            }

            this.draftGroupName = null;
        },

        addKafkaProducerBroker(newBroker) {
            this.monitor.kafkaProducerBrokers.push(newBroker);
        },

        addRabbitmqNode(newNode) {
            this.monitor.rabbitmqNodes.push(newNode);
        },

        /**
         * Validate form input
         * @returns {boolean} Is the form input valid?
         */
        isInputValid() {
            const result = validateMonitorPayload(this.monitor);
            if (!result.ok) {
                toast.error(this.$t(result.msgKey, result.msgParams || {}));
                return false;
            }
            return true;
        },

        resetToken() {
            this.monitor.pushToken = genSecret(pushTokenLength);
        },

        handleIntervalConfirm() {
            this.lowIntervalConfirmation.confirmed = true;
            this.submit();
        },

        /**
         * Submit the form data for processing
         * @returns {Promise<void>}
         */
        async submit() {
            this.processing = true;

            // Check user has confirmed use of low interval value. Only
            // do this if the interval value has changed since last save.
            if (
                this.lowIntervalConfirmation.editedValue &&
                (this.monitor.interval < 20 || this.monitor.retryInterval < 20) &&
                !this.lowIntervalConfirmation.confirmed
            ) {
                // The dialog will then re-call submit
                this.$refs.confirmLowIntervalValue.show();
                this.processing = false;
                return;
            }

            if (!this.monitor.name) {
                this.monitor.name = this.defaultFriendlyName;
            }

            if (!this.isInputValid()) {
                this.processing = false;
                return;
            }

            this.lowIntervalConfirmation.confirmed = false;
            this.lowIntervalConfirmation.editedValue = false;

            // 委托 Service 进行 Payload 的清理与格式化
            const formattedPayload = formatMonitorPayload(this.monitor);
            Object.assign(this.monitor, formattedPayload);

            let createdNewParent = false;

            if (this.draftGroupName && this.monitor.parent === -1) {
                // Create Monitor with name of draft group
                const res = await new Promise((resolve) => {
                    this.$root.add(
                        {
                            ...monitorDefaults,
                            type: "group",
                            name: this.draftGroupName,
                            interval: this.monitor.interval,
                            active: false,
                        },
                        resolve
                    );
                });

                if (res.ok) {
                    createdNewParent = true;
                    this.monitor.parent = res.monitorID;
                } else {
                    this.$root.toastError(res.msg);
                    this.processing = false;
                    return;
                }
            }

            if (this.isAdd || this.isClone) {
                const addPayload = this.inventoryAssetId
                    ? { ...this.monitor, inventoryAssetId: this.inventoryAssetId }
                    : this.monitor;
                this.$root.add(addPayload, async (res) => {
                    if (res.ok) {
                        // Guard: tagsManager 在 advanced tab 外可能未挂载
                        if (this.$refs.tagsManager) {
                            await this.$refs.tagsManager.submit(res.monitorID);
                        }

                        // ─── Inventory Auto-Bind ───────────────────────────────────────────
                        // If user selected an inventory asset, bind the new monitor to it.
                        // We await this to ensure the lifecycle_state is updated to 'deployed'
                        // before the router pushes to /inventory and triggers loadAssets().
                        if (this.inventoryAssetId) {
                            await new Promise((resolve) => {
                                this.$root.getSocket().emit(
                                    "bindInventoryAsset",
                                    { id: this.inventoryAssetId, monitor_id: res.monitorID },
                                    (bindRes) => {
                                        if (!bindRes.ok) {
                                            console.warn("[Inventory] Auto-bind failed:", bindRes.msg);
                                        }
                                        resolve();
                                    }
                                );
                            });
                        }
                        // ──────────────────────────────────────────────────────────────────

                        // Start the new parent monitor after edit is done
                        if (createdNewParent) {
                            await this.startParentGroupMonitor();
                        }
                        this.processing = false;

                        // If a Status Page was auto-created for this Group Monitor, notify the user
                        if (res.statusPageSlug) {
                            const spUrl = "/status/" + res.statusPageSlug;
                            this.$root.toastSuccess(
                                this.$t("Auto-created Status Page for this group.") + " → " + spUrl
                            );
                        }
                        
                        if (this.$route.query.inventoryAssetId) {
                            this.$router.push(`/inventory?justDeployed=${this.$route.query.inventoryAssetId}`);
                        } else {
                            this.$router.push("/dashboard/" + res.monitorID);
                        }
                    } else {
                        this.processing = false;
                    }

                    this.$root.toastRes(res);
                });
            } else {
                // Guard: tagsManager 在 advanced tab 外可能未挂载
                if (this.$refs.tagsManager) {
                    await this.$refs.tagsManager.submit(this.monitor.id);
                }

                this.$root.getSocket().emit("editMonitor", this.monitor, (res) => {
                    this.processing = false;
                    this.$root.toastRes(res);
                    this.init();

                    // If a Status Page was auto-created for this Group Monitor, notify the user
                    if (res.ok && res.statusPageSlug) {
                        const spUrl = "/status/" + res.statusPageSlug;
                        this.$root.toastSuccess(
                            this.$t("Auto-created Status Page for this group.") + " → " + spUrl
                        );
                    }

                    // Start the new parent monitor after edit is done
                    if (createdNewParent) {
                        this.startParentGroupMonitor();
                    }
                });
            }
        },

        async startParentGroupMonitor() {
            await sleep(2000);
            await this.$root.getSocket().emit("resumeMonitor", this.monitor.parent, () => {});
        },

        /**
         * Added a Notification Event
         * Enable it if the notification is added in EditMonitor.vue
         * @param {number} id ID of notification to add
         * @returns {void}
         */
        addedNotification(id) {
            this.monitor.notificationIDList[id] = true;
        },

        /**
         * Added a Proxy Event
         * Enable it if the proxy is added in EditMonitor.vue
         * @param {number} id ID of proxy to add
         * @returns {void}
         */
        addedProxy(id) {
            this.monitor.proxyId = id;
        },

        /**
         * Added a Docker Host Event
         * Enable it if the Docker Host is added in EditMonitor.vue
         * @param {number} id ID of docker host
         * @returns {void}
         */
        addedDockerHost(id) {
            this.monitor.docker_host = id;
        },

        /**
         * Adds a draft group.
         * @param {string} draftGroupName The name of the draft group.
         * @returns {void}
         */
        addedDraftGroup(draftGroupName) {
            this.draftGroupName = draftGroupName;
            this.monitor.parent = -1;
        },

        // Clamp timeout
        clampTimeout(timeout) {
            // limit to 80% of interval, narrowly avoiding epsilon bug
            const maxTimeout = ~~(this.monitor.interval * 8) / 10;
            const clamped = Math.max(0, Math.min(timeout, maxTimeout));

            // 0 will be treated as 80% of interval
            return Number.isFinite(clamped) ? clamped : maxTimeout;
        },

        calculatePingInterval() {
            // If monitor.type is not "ping", simply return the configured interval
            if (this.monitor.type !== "ping") {
                return this.monitor.interval;
            }

            // Calculate the maximum theoretical time needed if every ping request times out
            const theoreticalTotal = this.monitor.ping_count * this.monitor.ping_per_request_timeout;

            // The global timeout (aka deadline) forces ping to terminate, so the effective limit
            // is the smaller value between deadline and theoreticalTotal
            const effectiveLimit = Math.min(this.monitor.timeout, theoreticalTotal);

            // Add a 10% margin to the effective limit to ensure proper handling
            const adjustedLimit = Math.ceil(effectiveLimit * 1.1);

            // If the calculated limit is lower than the minimum allowed interval, use the minimum interval
            if (adjustedLimit < this.minInterval) {
                return this.minInterval;
            }

            return adjustedLimit;
        },

        finishUpdateInterval() {
            if (this.monitor.type === "ping") {
                // Calculate the minimum required interval based on ping configuration
                const calculatedPingInterval = this.calculatePingInterval();

                // If the configured interval is too small, adjust it to the minimum required value
                if (this.monitor.interval < calculatedPingInterval) {
                    this.monitor.interval = calculatedPingInterval;

                    // Notify the user that the interval has been automatically adjusted
                    toast.info(this.$t("pingIntervalAdjustedInfo"));
                }
            } else {
                // Update timeout if it is greater than the clamp timeout
                let clampedValue = this.clampTimeout(this.monitor.interval);
                if (this.monitor.timeout > clampedValue) {
                    this.monitor.timeout = clampedValue;
                }
            }
        },

        // Check Domain
        // Do nothing if not checked
        checkDomain() {
            console.log("checkDomain called");
            if (this.checkDomainDebounce != null) {
                clearTimeout(this.checkDomainDebounce);
            }

            if (!this.showDomainExpiryNotification) {
                this.domainExpiryUnsupportedReason = null;
                return;
            }

            this.checkDomainDebounce = setTimeout(() => {
                const { type, url, hostname, grpcUrl } = this.monitor;
                const data = {
                    type,
                    url,
                    hostname,
                    grpcUrl,
                };

                this.$root.getSocket().emit("checkDomain", data, (res) => {
                    console.log(data);
                    if (!res.ok) {
                        this.domainExpiryUnsupportedReason = res.msgi18n ? this.$t(res.msg, res.meta) : res.msg;
                    } else {
                        this.domainExpiryUnsupportedReason = null;
                    }
                });
            }, 500);
        },

        /**
         * Called when an inventory asset is selected in the picker.
         *
         * Reads the Pre-configured Monitor Pool fields stored in the asset and
         * applies them to the monitor form. The fields are:
         *   asset.asset_code        → monitor.name  (friendly_name)
         *   custom_json.monitor_type → monitor.type
         *   custom_json.hostname     → monitor.hostname / monitor.url
         *   asset.device_type        → monitor.device_role (Physical Role)
         *   asset.mac_address        → monitor.macAddress (physical ID)
         *
         * GIS, heartbeat, and realtime chains are NOT touched here.
         * They start only after the monitor is saved via the normal lifecycle.
         * @param {object} asset Inventory asset object
         */
        onInventoryAssetSelected(asset) {
            this.inventoryAssetId = asset.id;
            this.applyingInventoryPreset = true;

            const preset = buildInventoryDeployPreset(asset, this.sortedGroupMonitorList);

            // 1. Default Monitor Type to Ping (user can still switch manually afterwards)
            this.monitor.type = preset.type;

            // 2. Auto-fill Name: "<Region> <IntranetIP>" (or "<IntranetIP>" when region is empty)
            if (preset.name) {
                this.monitor.name = preset.name;
            }

            // 3. Auto-fill Hostname (intranet IP) & URL ("http://<intranetIP>")
            if (preset.hostname) {
                this.monitor.hostname = preset.hostname;
            }
            if (preset.url) {
                this.monitor.url = preset.url;
            }

            // 3b. Standard monitoring parameter defaults for inventory deployment
            this.monitor.interval = preset.interval;
            this.monitor.maxretries = preset.maxretries;
            this.monitor.timeout = preset.timeout;
            this.monitor.resendInterval = preset.resendInterval;

            // 4. Apply Physical Role (device_type mapped to monitor.device_role)
            if (preset.device_role) {
                this.monitor.device_role = preset.device_role;
            }

            // 5. MAC address, district (region), & geo coordinates
            if (preset.macAddress) {
                this.monitor.macAddress = preset.macAddress;
            }
            if (preset.district) {
                this.monitor.district = preset.district;
            }
            if (preset.latitude !== null && preset.latitude !== undefined) {
                this.monitor.latitude = preset.latitude;
            }
            if (preset.longitude !== null && preset.longitude !== undefined) {
                this.monitor.longitude = preset.longitude;
            }
            if (preset.data_cable_type && !this.monitor.data_cable_type) {
                this.monitor.data_cable_type = preset.data_cable_type;
            }
            if (preset.power_cable_type && !this.monitor.power_cable_type) {
                this.monitor.power_cable_type = preset.power_cable_type;
            }

            // 6. Region (group_id) → monitor.parent (区域 → 父组)
            if (preset.parent && !this.monitor.parent) {
                if (this.$root.monitorList && this.$root.monitorList[preset.parent]) {
                    this.monitor.parent = preset.parent;
                } else {
                    console.warn(`[Inventory] Pre-configured group ${preset.parent} no longer exists. Skipping assignment.`);
                }
            }

            // 7. Tags (tag_ids) → pre-fill TagsManager
            if (preset.tagIds.length > 0 && this.$refs.tagsManager) {
                this.$root.getSocket().emit("getTags", (res) => {
                    if (res.ok && res.tags) {
                        const matchedTags = res.tags.filter(t => preset.tagIds.includes(t.id));
                        for (const tag of matchedTags) {
                            // Only add if not already present
                            const alreadyAdded = this.$refs.tagsManager.newTags.some(nt => nt.id === tag.id);
                            if (!alreadyAdded) {
                                this.$refs.tagsManager.newTags.push({
                                    id: tag.id,
                                    name: tag.name,
                                    color: tag.color,
                                    value: "",
                                    new: true,
                                });
                            }
                        }
                    }
                });
            }

            this.$nextTick(() => {
                this.applyingInventoryPreset = false;
            });
        },

        /**
         * Called when the inventory asset link is cleared.
         * @returns {void}
         */
        onInventoryAssetCleared() {
            this.inventoryAssetId = null;
        },
    },
};
</script>

<style lang="scss" scoped>
@import "../assets/vars.scss";

textarea {
    min-height: 200px;
}

.xnet-asset-container {
    background: rgba(var(--bs-primary-rgb), 0.03);
    border-radius: 12px;
    border: 1px dashed rgba(var(--bs-primary-rgb), 0.3);
}

</style>
