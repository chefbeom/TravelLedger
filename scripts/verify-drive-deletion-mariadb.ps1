param(
    [Parameter(Mandatory = $true)][string]$Database,
    [string]$HostName = '127.0.0.1',
    [int]$Port = 3306,
    [Parameter(Mandatory = $true)][string]$User,
    [string]$Client = 'mariadb'
)
$ErrorActionPreference = 'Stop'
if ($Database -notmatch '^calen_verify_[a-zA-Z0-9_]+$') { throw 'Use a dedicated database named calen_verify_*.' }
if (-not $env:MYSQL_PWD) { throw 'Set MYSQL_PWD in the caller environment; do not pass a password as an argument.' }
function Invoke-Sql([string]$Sql) {
    $result = $Sql | & $Client --no-defaults --batch --skip-column-names --host=$HostName --port=$Port --user=$User $Database
    if ($LASTEXITCODE -ne 0) { throw 'MariaDB command failed.' }
    return ($result -join "`n").Trim()
}
$version = Invoke-Sql 'SELECT VERSION();'
if ($version -notmatch '^11\.4\.') { throw "Expected MariaDB 11.4, got $version" }
if ((Invoke-Sql "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='drive_object_deletions';") -ne '0') { throw 'The dedicated test database must not already contain the queue table.' }
$migration = Get-Content -Raw (Join-Path $PSScriptRoot '../backend/src/main/resources/db/migration/V20261211_068__drive_object_deletions.sql')
Invoke-Sql $migration | Out-Null
Invoke-Sql "INSERT INTO drive_object_deletions(bucket,object_key,attempts,next_attempt_at) VALUES ('fixture','object',0,NOW(6));" | Out-Null
Invoke-Sql $migration | Out-Null
if ((Invoke-Sql 'SELECT COUNT(*) FROM drive_object_deletions;') -ne '1') { throw 'Existing queue row was not preserved.' }
$shape = Invoke-Sql "SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='drive_object_deletions' AND ((column_name='id' AND data_type='bigint' AND is_nullable='NO' AND extra LIKE '%auto_increment%') OR (column_name='bucket' AND data_type='varchar' AND character_maximum_length=255 AND is_nullable='NO') OR (column_name='object_key' AND data_type='varchar' AND character_maximum_length=600 AND is_nullable='NO') OR (column_name='attempts' AND data_type='int' AND is_nullable='NO') OR (column_name='next_attempt_at' AND data_type='datetime' AND datetime_precision=6 AND is_nullable='NO'));"
if ($shape -ne '5') { throw 'Queue column structure is incompatible.' }
if ((Invoke-Sql "SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='drive_object_deletions';") -ne '5') { throw 'Unexpected queue columns.' }
if ((Invoke-Sql "SELECT GROUP_CONCAT(column_name ORDER BY seq_in_index SEPARATOR ',') FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='drive_object_deletions' AND index_name='PRIMARY';") -ne 'id') { throw 'Queue primary key is incompatible.' }
$index = Invoke-Sql "SELECT GROUP_CONCAT(column_name ORDER BY seq_in_index SEPARATOR ',') FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='drive_object_deletions' AND index_name='idx_drive_object_deletions_due';"
if ($index -ne 'next_attempt_at,id') { throw 'Queue due index is incompatible.' }
Invoke-Sql "START TRANSACTION; INSERT INTO drive_object_deletions(bucket,object_key,attempts,next_attempt_at) VALUES ('fixture','rollback',0,NOW(6)); ROLLBACK;" | Out-Null
if ((Invoke-Sql 'SELECT COUNT(*) FROM drive_object_deletions;') -ne '1') { throw 'Rollback did not preserve the queue.' }
Write-Output "068 isolated SQL checks passed on $version. Test table and fixture remain in $Database. This does not validate the full Flyway chain or Hibernate startup."
