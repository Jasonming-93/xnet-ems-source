<template>
    <div v-if="monitor.type === 'grpc-keyword'">
        <!-- Proto service enable TLS -->
        <h2 class="mt-5 mb-2">{{ $t("GRPC Options") }}</h2>
        <div class="my-3 form-check">
            <input
                id="grpc-enable-tls"
                v-model="monitor.grpcEnableTls"
                class="form-check-input"
                type="checkbox"
                value=""
            />
            <label class="form-check-label" for="grpc-enable-tls">
                {{ $t("Enable TLS") }}
            </label>
            <div class="form-text">
                {{ $t("enableGRPCTls") }}
            </div>
        </div>
        <!-- Proto service name data -->
        <div class="my-3">
            <label for="grpcServiceName" class="form-label">{{ $t("Proto Service Name") }}</label>
            <input
                id="grpcServiceName"
                v-model="monitor.grpcServiceName"
                type="text"
                class="form-control"
                :placeholder="protoServicePlaceholder"
                required
            />
        </div>

        <!-- Proto method data -->
        <div class="my-3">
            <label for="grpcMethod" class="form-label">{{ $t("Proto Method") }}</label>
            <input
                id="grpcMethod"
                v-model="monitor.grpcMethod"
                type="text"
                class="form-control"
                :placeholder="protoMethodPlaceholder"
                required
            />
            <div class="form-text">
                {{ $t("grpcMethodDescription") }}
            </div>
        </div>

        <!-- Proto data -->
        <div class="my-3">
            <label for="grpcProtobuf" class="form-label">{{ $t("Proto Content") }}</label>
            <textarea
                id="grpcProtobuf"
                v-model="monitor.grpcProtobuf"
                class="form-control"
                :placeholder="protoBufDataPlaceholder"
            ></textarea>
        </div>

        <!-- Body -->
        <div class="my-3">
            <label for="grpcBody" class="form-label">{{ $t("Body") }}</label>
            <textarea
                id="grpcBody"
                v-model="monitor.grpcBody"
                class="form-control"
                :placeholder="bodyPlaceholder"
            ></textarea>
        </div>
    </div>
</template>

<script>
export default {
    props: {
        modelValue: {
            type: Object,
            required: true,
        },
    },
    emits: ["update:modelValue"],
    computed: {
        monitor: {
            get() {
                return this.modelValue;
            },
            set(value) {
                this.$emit("update:modelValue", value);
            },
        },
        protoServicePlaceholder() {
            return this.$t("Example:", ["Health"]);
        },
        protoMethodPlaceholder() {
            return this.$t("Example:", ["check"]);
        },
        protoBufDataPlaceholder() {
            return this.$t("Example:", [
                `
syntax = "proto3";

package grpc.health.v1;

service Health {
  rpc Check(HealthCheckRequest) returns (HealthCheckResponse);
  rpc Watch(HealthCheckRequest) returns (stream HealthCheckResponse);
}

message HealthCheckRequest {
  string service = 1;
}

message HealthCheckResponse {
  enum ServingStatus {
    UNKNOWN = 0;
    SERVING = 1;
    NOT_SERVING = 2;
    SERVICE_UNKNOWN = 3;  // Used only by the Watch method.
  }
  ServingStatus status = 1;
}
            `,
            ]);
        },
        bodyPlaceholder() {
            return this.$t("Example:", [
                `
{
    "key": "value"
}`,
            ]);
        },
    },
};
</script>
