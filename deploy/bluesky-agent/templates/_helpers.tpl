{{- define "bluesky-agent.fullname" -}}
{{- if contains .Chart.Name .Release.Name -}}
{{- .Release.Name | trunc 50 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name .Chart.Name | trunc 50 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}

{{- define "bluesky-agent.selectorLabels" -}}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- define "bluesky-agent.labels" -}}
{{ include "bluesky-agent.selectorLabels" . }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{- end -}}

{{- define "bluesky-agent.image" -}}
{{ .Values.image.repository }}:{{ .Values.image.tag | default .Chart.AppVersion }}
{{- end -}}

{{- define "bluesky-agent.valkey.fullname" -}}
{{ include "bluesky-agent.fullname" . }}-valkey
{{- end -}}

{{- define "bluesky-agent.valkey.selectorLabels" -}}
app.kubernetes.io/name: {{ .Chart.Name }}-valkey
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- /* The Secret with VALKEY_URL */ -}}
{{- define "bluesky-agent.valkey.secretName" -}}
{{- if .Values.valkey.enabled -}}
{{ include "bluesky-agent.valkey.fullname" . }}
{{- else -}}
{{ required "externalValkey.existingSecret is required when valkey.enabled is false" .Values.externalValkey.existingSecret }}
{{- end -}}
{{- end -}}

{{- define "bluesky-agent.valkeyUrlEnv" -}}
- name: VALKEY_URL
  valueFrom:
    secretKeyRef:
      name: {{ include "bluesky-agent.valkey.secretName" . }}
      key: VALKEY_URL
{{- end -}}
