#!/bin/sh
# Поддельный bw для тестов `login/vault.rs`: состояние и журнал вызовов - в своём
# каталоге данных. Предупреждение в обоих потоках - как у настоящего на пустом
# каталоге.
d="$BITWARDENCLI_APPDATA_DIR"
echo "args=[$*] pw=${CCFZF_BW_PASSWORD-unset} session=${BW_SESSION-unset}" >> "$d/calls"
echo 'Could not find data file, "{data.json}"; creating it instead.'
echo 'Could not find data file, "data.json"; creating it instead.' >&2
case "$*" in
  *" status")
    server=null; [ -f "$d/server" ] && server="\"$(cat "$d/server")\""
    email=null; [ -f "$d/email" ] && email="\"$(cat "$d/email")\""
    echo "{\"serverUrl\":$server,\"userEmail\":$email,\"status\":\"$(cat "$d/status")\"}" ;;
  *" logout") echo 'You have logged out.' ;;
  *" config server "*) echo 'Saved setting `config`.' ;;
  *" unlock --check")
    if [ -f "$d/locked" ] || [ "$BW_SESSION" != "c2Vzc2lvbi1rZXk=" ]; then echo 'Vault is locked.' >&2; exit 1; fi
    echo 'Vault is unlocked!' ;;
  *" login "*|*" unlock "*)
    if [ "$CCFZF_BW_PASSWORD" != "master-pw" ]; then echo 'Invalid master password.' >&2; exit 1; fi
    printf 'c2Vzc2lvbi1rZXk=' ;;
  *" sync")
    if [ -f "$d/offline" ]; then echo 'Failed to fetch.' >&2; exit 1; fi
    echo 'Syncing complete.' ;;
  *" get item "*)
    if [ -f "$d/locked" ]; then echo 'Vault is locked.' >&2; exit 1; fi
    case "$*" in
      *00000000-0000-0000-0000-000000000001*) echo '{"object":"item","login":{"username":"demo","password":"site-pw","totp":"JBSW Y3DP EHPK 3PXP"}}' ;;
      *00000000-0000-0000-0000-000000000002*) echo '{"object":"item","login":{"username":"demo","password":"site-pw","totp":null}}' ;;
      *00000000-0000-0000-0000-000000000003*) echo '{"object":"item","notes":"site-pw"}' ;;
      *00000000-0000-0000-0000-000000000004*) echo '{"object":"item","login":{"username":"demo","password":null,"totp":null}}' ;;
      *00000000-0000-0000-0000-000000000005*) echo '{"object":"item","login":{"username":"demo","password":""}}' ;;
      *) echo 'Not found.' >&2; exit 1 ;;
    esac ;;
  *) echo "unknown command" >&2; exit 2 ;;
esac
