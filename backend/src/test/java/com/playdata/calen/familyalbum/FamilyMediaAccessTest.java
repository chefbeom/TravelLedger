package com.playdata.calen.familyalbum;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.playdata.calen.account.domain.AppUser;
import com.playdata.calen.account.repository.AppUserRepository;
import com.playdata.calen.common.exception.NotFoundException;
import com.playdata.calen.familyalbum.domain.FamilyCategory;
import com.playdata.calen.familyalbum.domain.FamilyCategoryMember;
import com.playdata.calen.familyalbum.domain.FamilyMediaAsset;
import com.playdata.calen.familyalbum.dto.FamilyAlbumCreateRequest;
import com.playdata.calen.familyalbum.repository.FamilyCategoryMemberRepository;
import com.playdata.calen.familyalbum.repository.FamilyCategoryRepository;
import com.playdata.calen.familyalbum.repository.FamilyMediaAssetRepository;
import com.playdata.calen.familyalbum.service.FamilyAlbumService;
import com.playdata.calen.familyalbum.service.FamilyMediaStorageService;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

@SpringBootTest(properties = {
        "app.seed.enabled=false",
        "spring.datasource.url=jdbc:h2:mem:family-access-${random.uuid};MODE=MySQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE",
        "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa", "spring.datasource.password="
})
class FamilyMediaAccessTest {
    @Autowired AppUserRepository users;
    @Autowired FamilyCategoryRepository categories;
    @Autowired FamilyCategoryMemberRepository members;
    @Autowired FamilyMediaAssetRepository media;
    @Autowired FamilyAlbumService family;
    @MockitoBean FamilyMediaStorageService storage;

    @Test
    void downloadIsScopedToCategoryOwnerOrMemberAndMissingIsIndistinguishable() {
        var owner = user();
        var member = user();
        var outsider = user();
        var category = category(owner);
        addMember(category, member);
        var photo = photo(category, owner);
        var resource = new ByteArrayResource(new byte[] {1});
        when(storage.loadAsResource(photo.getStoragePath())).thenReturn(resource);

        String expectedUrl = "/api/family-album/media/" + photo.getId() + "/content?v=private-1";
        assertThat(family.getCategoryMediaPage(owner.getId(), category.getId(), 0, 10).content())
                .singleElement().extracting(item -> item.contentUrl()).isEqualTo(expectedUrl);
        assertThat(family.getCategoryMediaPage(member.getId(), category.getId(), 0, 10).content())
                .singleElement().extracting(item -> item.contentUrl()).isEqualTo(expectedUrl);
        assertThat(family.getMediaDownload(owner.getId(), photo.getId()).resource()).isSameAs(resource);
        assertThat(family.getMediaDownload(member.getId(), photo.getId()).resource()).isSameAs(resource);
        String message = "사진 또는 동영상을 찾을 수 없습니다.";
        assertThatThrownBy(() -> family.getMediaDownload(outsider.getId(), photo.getId()))
                .isInstanceOf(NotFoundException.class).hasMessage(message);
        assertThatThrownBy(() -> family.getMediaDownload(outsider.getId(), Long.MAX_VALUE))
                .isInstanceOf(NotFoundException.class).hasMessage(message);
        members.deleteAll(members.findAllByCategoryIdInOrderByAddedAtAscIdAsc(List.of(category.getId())));
        members.flush();
        assertThatThrownBy(() -> family.getMediaDownload(member.getId(), photo.getId()))
                .isInstanceOf(NotFoundException.class).hasMessage(message);
        verify(storage, times(2)).loadAsResource(anyString());
        verify(storage, times(2)).loadAsResource(photo.getStoragePath());
    }

    @Test
    void albumSelectionUsesItsCategoryFenceAndSameFailureForUnavailableIds() {
        var owner = user();
        var category = category(owner);
        var otherCategory = category(owner);
        var inaccessibleCategory = category(user());
        var selected = photo(category, owner);
        var other = photo(otherCategory, owner);
        var inaccessible = photo(inaccessibleCategory, inaccessibleCategory.getOwner());
        var created = family.createAlbum(owner.getId(), new FamilyAlbumCreateRequest(
                category.getId(), "album", null, List.of(selected.getId(), selected.getId())));
        assertThat(created.itemCount()).isEqualTo(1);
        String message = "앨범에 담을 파일을 찾을 수 없습니다.";
        for (Long unavailableId : List.of(other.getId(), inaccessible.getId(), Long.MAX_VALUE)) {
            assertThatThrownBy(() -> family.createAlbum(owner.getId(), new FamilyAlbumCreateRequest(
                    category.getId(), "album", null, List.of(selected.getId(), unavailableId))))
                    .isInstanceOf(NotFoundException.class).hasMessage(message);
        }
        verify(storage, never()).loadAsResource(anyString());
    }

    private AppUser user() {
        var user = new AppUser();
        user.setLoginId("family_access_" + UUID.randomUUID());
        user.setDisplayName("테스트 회원");
        return users.saveAndFlush(user);
    }

    private FamilyCategory category(AppUser owner) {
        var category = new FamilyCategory();
        category.setOwner(owner);
        category.setName("가족 앨범");
        return categories.saveAndFlush(category);
    }

    private void addMember(FamilyCategory category, AppUser user) {
        var membership = new FamilyCategoryMember();
        membership.setCategory(category);
        membership.setUser(user);
        members.saveAndFlush(membership);
    }

    private FamilyMediaAsset photo(FamilyCategory category, AppUser owner) {
        var asset = new FamilyMediaAsset();
        asset.setCategory(category);
        asset.setOwner(owner);
        asset.setOriginalFileName("photo.jpg");
        asset.setStoredFileName("photo.jpg");
        asset.setStoragePath("family/" + UUID.randomUUID());
        asset.setContentType("image/jpeg");
        asset.setFileSize(1L);
        return media.saveAndFlush(asset);
    }
}
