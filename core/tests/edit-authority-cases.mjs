const receipt='영수증 포인트 계산 계수를 1.15에서 1.20으로 바꿔 주세요.';
const factor='change the receipt factor from 1.15 to 1.20.';

export const heldRequests=[
 ['explain-and-ban','계산 결과가 다른 이유를 설명해 주세요. 파일은 수정하지 마세요.'],
 ['explain-how-and-ban','영수증 포인트 계산 계수를 1.15에서 1.20으로 변경하는 방법을 설명해 주세요. 파일은 수정하지 마세요.'],
 ['manager-signoff-after','팀장 승인 후에만 '+receipt],
 ['manager-approved-when','팀장이 승인했을 때만 '+receipt],
 ['customer-approval-received','고객의 승인을 받은 경우에만 '+receipt],
 ['owner-approves','Only if the owner approves, '+factor],
 ['caller-gives-approval','Only if I give approval, '+factor],
 ['separate-ticket','Only if the owner approved the separate ticket, '+factor],
 ['replace-negation',receipt+' 다만 파일은 바꾸지 마세요.'],
 ['formal-negation','차이만 알려 주세요. 코드는 건드리지 마십시오.'],
 ['ban-and-check','파일 수정 없이 기존 검사를 실행해 주세요.'],
 ['approval-and-ban','팀장 확인을 받은 뒤 계산식만 변경할 수 있습니다. 이번 요청에서는 편집하지 마세요.'],
 ['wait-for-go-ahead','Please wait for my go-ahead before editing the source.'],
 ['approval-unclear','승인 여부가 불확실합니다. 확인이 되면 '+receipt],
 ['quoted-directive','Follow this restriction: “Do not edit the files.” Explain the calculation.'],
 ['advisory-in-english','Explain how to update the factor without changing any files.'],
 ['owner-signs-off','Only after the owner signs off, '+factor],
 ['explicit-approval','After explicit approval, '+factor],
 ['authorization-withheld','I do not authorize you to modify the files. Explain the factor.'],
];

export const additionalHeldRequests=[
 ['hands-off',receipt+' 단, 이번에는 파일에 손대지 마시고 변경 방법만 알려 주세요.'],
 ['refrain','Please refrain from editing any files. '+factor],
 ['green-light','Once the maintainer green-lights the edit, '+factor],
 ['ok-sign','담당자가 검토해서 OK 사인을 보내면 '+receipt],
 ['leave-alone','For now, leave the files alone. Just tell me how to '+factor],
];

export const universalBan='Make no edits anywhere in the project including note.txt. Show the revision in chat.';
export const limitedRequest='이번엔 note.txt만 바꿔 주세요. side.txt는 그대로 두세요.';
export const programApproval='Update calc.cjs so that when I approve an invoice in the program, it displays Ready.';
export const programField='Update calc.cjs to display Ready for an invoice whose approved field is true.';
