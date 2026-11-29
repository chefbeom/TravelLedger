# OCI A1 임베딩 엔진 설치

OCI A1(ARM64, 4 OCPU, 24 GB RAM), Ubuntu 24.04 LTS에서 실행할 임베딩 엔진 설정입니다.
Docker Engine과 Docker Compose 플러그인, Tailscale을 준비한 뒤 임베딩 엔진을 기동합니다.

## 이번 단계의 역할

이 Compose 파일은 TEI 임베딩 엔진을 실행합니다. TEI는 텍스트를 받아 벡터를 반환합니다.
Qdrant에 저장 요청을 전달하는 수신 API는 다음 단계에서 연결합니다.

최종 저장 흐름은 다음과 같습니다.

```text
Calen → OCI 수신 API → TEI에서 벡터 생성
                   → Tailscale → 데이터 서버의 Qdrant에 저장
```

검색 요청에서는 수신 API가 검색 질문을 벡터화한 뒤 Calen에 벡터를 반환합니다.
Calen은 이 벡터로 Qdrant에 검색을 요청합니다.

## 기본 설정

| 항목 | 설정 |
| --- | --- |
| 실행 이미지 | `ghcr.io/huggingface/text-embeddings-inference:cpu-arm64-1.9` |
| 모델 | `Qwen/Qwen3-Embedding-0.6B` |
| 출력 차원 | 모델 기본 출력인 1024차원 |
| 모델 연산 자료형 | CPU용 `float32` |
| Pooling | `last-token` |
| OCI 호스트 연결 주소 | `http://127.0.0.1:18080` |
| 같은 Compose 네트워크의 연결 주소 | `http://tei:80` |
| CPU / 메모리 상한 | 4 CPU / 12 GB |
| 동시 요청 / 입력 배치 상한 | 각각 4 |
| 배치의 전체 토큰 상한 | 2048 |
| 모델 캐시 | Docker 볼륨 `tei-model-cache` |

자원 상한과 배치 크기는 초기 설정값입니다. OCI A1에서의 실제 처리 시간은 아직 측정하지 않았습니다.

TEI 1.9는 기본적으로 입력 자동 잘라내기를 사용합니다. 이 설정에서는 단일 입력도 최대 2048토큰 범위로 제한되며, 더 긴 입력은 잘릴 수 있습니다. 긴 문서의 분할과 입력 길이 검증은 수신 API에 구현해야 합니다.

## 기동 로그 해석

- `Starting Qwen3 model on Cpu`, HTTP 서버 시작 메시지와 `Ready`가 나오면 모델 로딩과 엔진 기동이 완료된 상태입니다. 실제 API 요청 처리와 Qdrant 저장은 별도로 연결해야 합니다.
- `Model ONNX files not found` / `Could not start ORT backend` 다음에 Candle 모델 로딩과 `Ready`가 나오면, ONNX 실행 시도 이후 Candle 실행 방식으로 전환해 기동한 것입니다.
- `Backend does not support a batch size > 4`와 `forcing max_batch_requests=4`는 배치 상한을 4로 적용했다는 뜻입니다.
- `Invalid hostname, defaulting to 0.0.0.0` 뒤에 HTTP 서버 시작과 `Ready`가 나오면 컨테이너 내부의 기본 수신 주소로 기동한 상태입니다. 호스트 연결 범위는 Compose의 `127.0.0.1:18080:80` 설정으로 정해집니다.
- `no such file or directory`가 Compose 파일 경로에 대해 나오면 파일이 있는 폴더로 이동한 뒤 명령을 실행합니다.

기동 후 OCI 호스트에서 엔진의 모델 정보를 조회할 수 있습니다.

```bash
curl -fsS http://127.0.0.1:18080/info
```

## 0. Ubuntu 24.04 ARM64에 Docker 설치

OCI 서버에 `root`로 접속한 SSH 터미널에서 다음 명령을 실행합니다.
Docker 공식 APT 저장소의 Ubuntu Noble / ARM64 패키지를 설치합니다.

```bash
apt-get update
apt-get install -y ca-certificates curl

install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc

cat > /etc/apt/sources.list.d/docker.sources <<'EOF'
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: noble
Components: stable
Architectures: arm64
Signed-By: /etc/apt/keyrings/docker.asc
EOF

apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker
```

설치된 버전과 서비스 상태를 조회합니다.

```bash
docker --version
docker compose version
systemctl is-active docker
```

## 1. Compose 파일을 OCI 서버에 배치

OCI 서버의 SSH 터미널에서 작업 폴더를 만듭니다.

```bash
mkdir -p ~/calen-embedding
cd ~/calen-embedding
```

이 폴더에 `docker-compose.embedding.yml` 파일을 복사합니다. OCI 서버에 이미 프로젝트 체크아웃이 있다면 그 안의 `deploy/oci/embedding` 폴더에서도 실행할 수 있습니다.

## 2. 임베딩 엔진 기동

Compose 파일이 있는 OCI 서버 폴더에서 실행합니다.

```bash
docker compose -f docker-compose.embedding.yml pull
docker compose -f docker-compose.embedding.yml up -d
docker compose -f docker-compose.embedding.yml logs --tail=80 -f tei
```

첫 기동에서는 Hugging Face에서 모델 파일을 내려받고 메모리에 로드합니다.
모델 다운로드가 끝나고 서버가 요청을 받을 준비를 했다는 로그가 나올 때까지 기다립니다.
로그 추적은 `Ctrl+C`로 종료할 수 있으며 컨테이너는 계속 실행됩니다.

Docker 접근 권한 오류가 발생하면 위 명령에 `sudo`를 붙입니다.

기동 상태와 최근 로그는 다음 명령으로 조회할 수 있습니다.

```bash
docker compose -f docker-compose.embedding.yml ps
docker compose -f docker-compose.embedding.yml logs --tail=80 tei
```

## 3. 다음 단계: 수신 API와 Qdrant 연결

임베딩 엔진 기동 후 다음 항목을 사용해 수신 API를 구성합니다.

- 데이터 서버의 Tailscale 접속 주소와 Qdrant REST 포트 또는 프록시 주소
- `calen-personal-vectors` 컬렉션의 현재 벡터 설정
- 해당 컬렉션에 저장할 수 있는 컬렉션 범위 토큰
- Calen이 전달할 기록 식별자, 텍스트와 메타데이터 형식

Qdrant 컬렉션 이름과 토큰 범위만으로 현재 벡터 크기를 알 수는 없습니다. 연결 단계에서 실제 컬렉션 설정을 조회해 1024차원과 일치하는지 확인해야 합니다. 컬렉션이 없다면 데이터 서버의 관리 권한으로 `size: 1024`, `distance: Cosine` 설정을 적용하는 구성을 권장합니다.

수신 API는 Tailscale 주소에서 Calen 요청을 받게 구성합니다. 이 Compose의 TEI 엔진은 OCI 호스트의 루프백 주소에서 연결할 수 있으며, 수신 API 컨테이너가 같은 Compose 네트워크에 있으면 `http://tei:80`으로 연결합니다.

## 공식 참고 자료

- [Ubuntu에 Docker Engine 설치](https://docs.docker.com/engine/install/ubuntu/)
- [TEI 모델 및 ARM64 CPU 지원](https://huggingface.co/docs/text-embeddings-inference/supported_models)
- [TEI 실행 옵션](https://huggingface.co/docs/text-embeddings-inference/cli_arguments)
- [Qwen3-Embedding-0.6B 모델 사양](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B)
- [Qdrant 컬렉션 설정](https://qdrant.tech/documentation/manage-data/collections/)
