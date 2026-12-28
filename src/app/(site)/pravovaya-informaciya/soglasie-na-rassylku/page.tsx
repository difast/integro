import type { Metadata } from "next";
import Link from "next/link";
import { company } from "@/config/company";
import { legalDocuments } from "@/config/legal";
import { mailingConsentRevision } from "@/lib/mailing/model";

export const metadata: Metadata = { title: legalDocuments.mailingConsent.title };

export default function MailingConsentPage() {
  return (
    <article className="container-page py-12 sm:py-16">
      <div className="max-w-3xl space-y-5 text-body">
        <h1 className="text-3xl font-semibold text-ink sm:text-4xl">{legalDocuments.mailingConsent.title}</h1>
        <p className="text-muted">Редакция {mailingConsentRevision}</p>
        <p>Отмечая поле подписки в форме заявки, я добровольно соглашаюсь получать по указанной электронной почте информационные и рекламные письма {company.legalName} о новостях и услугах компании.</p>
        <p>Для подтверждения подписки, отправки писем и учёта отписки я разрешаю обрабатывать адрес электронной почты, сведения о моём согласии, его подтверждении, отправке писем и об отзыве согласия.</p>
        <p>Подписка активируется после подтверждения по электронной почте. Подписка добровольная, и заявку можно отправить без неё.</p>
        <p>
          Я могу отозвать согласие в любой момент по ссылке в письме или сообщив об этом на адрес{" "}
          <a className="text-link" href={`mailto:${company.contacts.email}`}>{company.contacts.email}</a>.
          После отписки рассылка прекращается. Сведения об отзыве используются для исключения адреса из рассылки и учёта отзыва.
        </p>
        <p><Link href={legalDocuments.policy.href} className="text-link">Политика обработки персональных данных</Link></p>
      </div>
    </article>
  );
}
