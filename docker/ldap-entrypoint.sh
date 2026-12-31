#!/bin/sh
# 内置 OpenLDAP 目录服务启动脚本：
# 首次启动时生成 slapd 配置并写入基础条目（Base DN 与用户 OU），之后直接启动 slapd。
set -eu

BASE_DN="${LDAP_BASE_DN:-dc=servhub,dc=local}"
BIND_DN="${LDAP_BIND_DN:-cn=servhub,${BASE_DN}}"
BIND_PASSWORD="${LDAP_BIND_PASSWORD:-}"
USERS_OU="${LDAP_USERS_OU:-ou=users}"
DATA_DIR="/var/lib/openldap/openldap-data"
CONF="/etc/openldap/slapd.conf"
RUN_DIR="/var/run/openldap"

if [ -z "$BIND_PASSWORD" ]; then
  echo "[ldap] LDAP_BIND_PASSWORD 未配置，拒绝启动" >&2
  exit 1
fi

mkdir -p "$DATA_DIR" "$RUN_DIR"
chmod 700 "$DATA_DIR"

HASH="$(slappasswd -h '{SSHA}' -s "$BIND_PASSWORD")"

cat > "$CONF" <<EOF
include /etc/openldap/schema/core.schema
include /etc/openldap/schema/cosine.schema
include /etc/openldap/schema/inetorgperson.schema
include /etc/openldap/schema/servhub.schema
pidfile $RUN_DIR/slapd.pid
argsfile $RUN_DIR/slapd.args
modulepath /usr/lib/openldap
moduleload back_mdb
database mdb
maxsize 1073741824
suffix "$BASE_DN"
rootdn "$BIND_DN"
rootpw $HASH
directory $DATA_DIR
index objectClass eq
index uid eq
index cn eq
index mail eq
access to attrs=userPassword by anonymous auth by self write by * none
access to * by users read by * none
EOF

if [ ! -f "$DATA_DIR/data.mdb" ]; then
  echo "[ldap] 首次启动，初始化目录：$BASE_DN（用户 OU：$USERS_OU）"
  DC_VALUE="$(printf '%s' "$BASE_DN" | sed -n 's/^dc=\([^,]*\).*/\1/p')"
  OU_VALUE="$(printf '%s' "$USERS_OU" | sed 's/^ou=//')"
  cat > /tmp/init.ldif <<EOF
dn: $BASE_DN
objectClass: top
objectClass: dcObject
objectClass: organization
o: ServHub
dc: $DC_VALUE

dn: $USERS_OU,$BASE_DN
objectClass: top
objectClass: organizationalUnit
ou: $OU_VALUE
EOF
  if ! slapadd -f "$CONF" -l /tmp/init.ldif; then
    echo "[ldap] 初始化目录数据失败" >&2
    exit 1
  fi
  rm -f /tmp/init.ldif
fi

chown -R ldap:ldap /var/lib/openldap "$RUN_DIR"
exec slapd -f "$CONF" -d 0 -u ldap -g ldap
