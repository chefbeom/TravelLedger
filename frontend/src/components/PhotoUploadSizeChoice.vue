<script setup>
import { useId } from 'vue'
import { PHOTO_UPLOAD_SIZES, photoUploadSize, setPhotoUploadSize } from '../lib/photoUploadSize'

defineProps({ disabled: Boolean })
const id = useId()
</script>

<template>
  <div class="photo-upload-size">
    <label :for="id">사진 크기</label>
    <select :id="id" :value="photoUploadSize" :disabled="disabled" :aria-describedby="photoUploadSize === 'small' ? `${id}-help` : undefined" @change="setPhotoUploadSize($event.target.value)">
      <option v-for="item in PHOTO_UPLOAD_SIZES" :key="item.value" :value="item.value">{{ item.label }}</option>
    </select>
    <small v-if="photoUploadSize === 'small'" :id="`${id}-help`">큰 JPG 사진만 줄입니다. 촬영 날짜와 위치는 그대로 남지만, 원본은 저장되지 않습니다.</small>
  </div>
</template>

<style scoped>
.photo-upload-size { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 4px 10px; min-width: 0; }
.photo-upload-size label { font-size: .85rem; }
.photo-upload-size select { box-sizing: border-box; width: 100%; min-width: 0; min-height: 44px; font-size: 1rem; }
.photo-upload-size small { grid-column: 1 / -1; font-size: .8rem; line-height: 1.5; color: var(--rm-text-soft, var(--text-soft, inherit)); }
</style>
