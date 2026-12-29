# Başlangıç

Obelus'u kendi bilgisayarınızda çalıştırmak için kısa kılavuz. Ayrıntılar İngilizce belgelerde:
[kurulum](05-installation.md), [özellikler](04-features.md), [yayına alma](08-deployment.md).

## Kurulum (Windows 11)

1. [Node.js](https://nodejs.org) kurun. Terminalde tek komut yeter; sonra terminali kapatıp yeniden açın:

   ```
   winget install OpenJS.NodeJS.LTS
   ```

2. ZIP dosyasını bir klasöre açın ve klasörü VS Code ile açın (**File, Open Folder**).
3. **Terminal, New Terminal** ile terminali açın ve şunları yazın:

   ```
   npm install
   npm run dev
   ```

4. Tarayıcıda **http://localhost:4610** adresini açın. Site Türkçe açılır; dili üst menüden değiştirebilirsiniz.
5. Herhangi bir e-posta adresiyle hesap açın (örneğin `ben@example.com`) ve **Örnek faturalarla göz at** seçeneğini seçin.

Durdurmak için terminalde <kbd>Ctrl</kbd>+<kbd>C</kbd>. Ayar dosyası gerekmez; veriler `data` klasöründe durur. Yaklaşık 460 MB
bellek kullanır, 8 GB RAM fazlasıyla yeter.

PowerShell `running scripts is disabled on this system` derse `npm` yerine `npm.cmd` yazın.

## İlk denemeler

- **Kendi faturanız:** e-Fatura XML dosyalarını ya da içinde birçok fatura olan ZIP dosyasını **Fatura yükle** sayfasına bırakın.
  Dosyalar bilgisayarınızdan çıkmaz, çünkü sunucu da sizin bilgisayarınızda çalışır.
- **E-postalar** posta sunucusu tanımlanmadığı için gönderilmez, `data/outbox` klasörüne sayfa olarak yazılır. Hesap onay
  bağlantısını oradan açabilirsiniz.
- **Örnek dosyalar:** `npm run samples` komutu `samples` klasörüne 87 uydurma fatura ve iki fiyat listesi yazar.
- **Ödemeler** test aşamasındadır. Stripe anahtarı girilmeden ücretli plan seçilemez.

## Türk faturaları

![Anlaşılan fiyatın üzerinde kesilmiş iki satır işaretli, doğru fiyatlar kırmızı kalemle yanında](images/invoice-tr.png)

Bu örnekteki şirketler uydurmadır. Sarı satırlar anlaşılan fiyatın üzerinde; doğru fiyat ve tutar kırmızıyla yazılır.

- Türkiye'de iadeyi alıcı keser. Kestiğiniz **iade faturasını** yükleyin; Obelus onu ilgili talebin karşılığı olarak önerir.
  Bunun için şirket ayarlarına vergi numaranızı yazın.
- Satış türünde kestiğiniz **fiyat farkı faturasını** Obelus ayırt edemez. O iadeyi talebin içinde elle girin.
- **Tevkifat** ve **ÖTV** okunur, yanlış alarm üretmez. Bu okuma resmi yapıya göre yazıldı, ama yalnızca testler için hazırlanmış
  dosyalarla denendi. Kendi e-Fatura dosyalarınızla denemek yapılacak ilk iştir.

## Satışa başlamadan önce

Yazılım hazır, ama şunları bir insan yapmalı. Tam liste: [yayın kontrol listesi](10-release-checklist.md).

1. Gerçek faturalarla deneyin, izin alarak en az üç şirkette.
2. Adı marka sicillerinde araştırın ve alan adını alın.
3. Gizlilik metnini ve koşulları bir avukata okutun (KVKK ve GDPR).
4. Çevirileri ve mektupları, o dili ana dili olarak konuşan birine okutun.
5. Stripe'ın şirketinizin bulunduğu ülkede hesap açıp açmadığına [resmi listeden](https://stripe.com/global) bakın. **Türkiye için
   bu doğrulanamadı:** kaynaklar birbiriyle çelişiyor. Açmıyorsa yurt dışında bir şirket ya da başka bir ödeme sağlayıcısı
   gerekir; bu da programda değişiklik demektir. O yüzden bunu en başta netleştirin.
