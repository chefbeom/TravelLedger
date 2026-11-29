# AIConnect 공개 경로 이미지 분석 스트리밍

`APP_LEDGER_AI_IMAGE_SSE_ENABLED=true`는 이미지 분석의 OpenAI 호환 Chat Completions만 SSE로 수신하고, 완료된 답변을 기존 이미지 분석 결과 형식으로 취합한다. 기본값은 `false`이며 Ollama 네이티브 요청, 가계부 분석, Excel 분석은 바뀌지 않는다. 모든 이미지 분석용 OpenAI 호환 대상에 적용되는 전역 옵션이므로 현재 선택된 Provider가 SSE를 지원하는지 확인한 뒤에만 켠다.

기존 Tailscale 운영 주소와 값은 자동 변경하지 않는다. 새 공개 주소 시험에서 Calen의 Base URL은 `https://api.aiconnectgateway.com`, Chat 경로는 `/v1/chat/completions`, 모델 경로는 `/v1/models`로 구성하고, 호스트 허용 목록에 해당 호스트를 명시적으로 추가한다. API 키는 환경·보안 설정에만 보관하며 문서·로그에 기록하지 않는다.

SSE 오류, 중간 끊김, `[DONE]` 누락, 출력 길이 제한이나 빈 답변은 부분 분석 결과를 성공으로 처리하지 않는다. 자동 재시도하지 않으므로 중복 과금 위험을 추가하지 않는다. 스트리밍 연결을 지원하지 않는 대상은 설정을 끄고 별도로 해결한다.

스트리밍이 모든 장시간 요청을 보장하지는 않는다. AIConnect가 첫 바이트를 내보내기 전의 대기·모델 초기화가 Cloudflare 제한을 넘으면 여전히 오류가 날 수 있다. 공개 주소에서 실제 긴 이미지 입력, 첫 바이트 지연, 취소·서버 중단·요금 및 출력 정확도를 검증하기 전에는 기존 Tailscale 경로를 운영에서 교체하지 않는다.
