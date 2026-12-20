---
type: guide
tags: [han, tr, rag, assistant]
---

# “Bu çalışma alanında ara” ve “Model araçları” neden pasif?

**İki izni kontrol edin.** Önce **Model seç** üzerinden bir embedding modeli indirip anlamsal aramayı etkinleştirin. Sonra **Ayarlar → Entegrasyonlar & AI** içinde **Sohbet asistanı** açıkken **Sohbette bulunan ilgili not parçalarını da sağlayıcıya gönder** kutusunu işaretleyin. Anlamsal arama tek başına not paylaşımını açmaz.

Araç seçeneği için OpenAI, OpenRouter, özel OpenAI uyumlu uç veya Ollama gerekir. Gemini ve Anthropic bağlantılarında **Bu çalışma alanında ara** kullanılır. Yerel Gemma ile de iki ayar gereklidir.

## Hangi paylaşım kapsamını seçmeliyim?

- **Genel · not paylaşma** yalnız soruyu ve aynı kapsamdaki yakın sohbeti kullanır.
- **Açık not ve ekler** geçerli taslağı ve elle seçilen notları ekler.
- **Bu çalışma alanında ara** metin ve vektör sonuçlarından en fazla altı ek bölüm seçer. Bir not en fazla iki ek bölüm sağlar.
- **Model araçları · ara ve oku** modele iki ek istekle arama ve bölüm seçme imkânı verir. `search_notes` en fazla beş kısa alıntı döndürür. `read_passage` yalnız bu sonuçlardan birini genişletebilir. Araçlar dosya yazamaz.

## RAG cevabını nasıl denetlerim?

RAG, yanıt üretilmeden önce soruyla ilişkili metnin bulunup modele bağlam olarak sunulmasıdır. “Pusula pilotu neden ertelendi? Kaynak göster.” diye sorun. Gönderilen kaynaklarda işaretli numarayı açın. Arama eşleşmesi ilgili bölümü vurgular. İşaret, modelin atıf yaptığını gösterir. İddianın doğru olduğunu metinden kontrol edin.

İndeks eksikse sonuçlar sınırlı olabilir. Araç çağrısı desteklenmezse otomatik arama denenebilir. İlgili not bulunamazsa daha belirgin bir proje adı yazın veya kaynağı elle ekleyin.

---

[[00 Buradan Başla]]  ·  [[15 Arama Modelleri ve İndeksleme]]  ·  [[16 HAN Asistanı ve Sohbetler]]  ·  [[18 Yerel Gemma ve LLM Ayarları]]
